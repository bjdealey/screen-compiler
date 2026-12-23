# Spec: coss ui components in the preview (delta)

This adds to [SPEC.md](SPEC.md) and wins over it on what the preview can load. The reasons are in
[ADR-0010](../docs/adr/0010-packages-in-the-preview.md).

## Objective

The owner copies a particle from the coss ui site, pastes it into the editor, and sees it work in
the preview. Today it shows a placeholder, for two reasons:

1. The particle imports coss files, such as `@/components/ui/accordion`, that aren't in the project.
2. Those files import npm packages, such as `@base-ui/react`, that the preview can't load.

## Packages the preview can load

The preview has its own copy of a fixed list of packages:

| Specifier                  | Version                                    |
| -------------------------- | ------------------------------------------ |
| `@base-ui/react/<part>`    | the version coss uses at the pinned commit |
| `lucide-react`             | the version coss uses at the pinned commit |
| `clsx`                     | the version `apps/web` already uses        |
| `tailwind-merge`           | the version `apps/web` already uses        |
| `class-variance-authority` | the version `apps/web` already uses        |

- `<part>` is one of the parts that coss's own files and particles import at the pinned commit. The
  full list of specifiers is one constant in `packages/shared`.
- Only an exact specifier matches. `@base-ui/react` alone, or a path inside a package that isn't
  listed, is still an outside package.
- An uploaded file wins: a specifier that an alias or a relative path resolves to a file never
  reaches the list.
- The packages use the preview's own React.
- Named, namespace and default imports all work, as they do in an app built with Vite.
- **Loaded on demand.** The frame fetches only the packages its modules import, once, before any
  module runs. A project that imports none fetches nothing extra.
- While they load, the frame holds the latest `render` message, as it does today before `load`.
- **If a package can't be fetched,** the frame reports a load error naming it. Components that need
  it show an error box; every other component still renders.
- The export doesn't change. It never contains a package, and its type check still declares outside
  packages as `any`.

## Clearer placeholders

A placeholder, and the matching problem in the library, says which of the two cases it is:

- **A file that isn't in the project:** a relative import, or one that starts with an alias.
  "Particle can't be previewed: the file "@/components/ui/accordion" isn't in the project."
- **A package the preview doesn't have:** anything else. "Particle can't be previewed: the preview
  doesn't have the package "next/link". It still exports normally."

If a component has both, the message says both.

## Adding missing coss files

The editor carries a copy of coss ui's files: everything in `ui`, `lib` and `hooks` at the pinned
commit, with imports written the way the coss site writes them (`@/components/ui/…`, `@/lib/…`,
`@/hooks/…`).

After each analysis, the library looks at the unresolved imports. An import counts as a missing
coss file when both of these hold:

- it starts with one of the project's aliases;
- the path it resolves to ends in `components/ui/<name>`, `lib/<name>` or `hooks/<name>`, and coss
  has a file with that name in that folder.

When there is at least one, and the project has a `@/` alias, the library shows a notice above the
file list:

> **Some components need coss ui files**
> accordion isn't in the project.
> [Add 2 coss files]

- The button adds the missing files **and every coss file they import in turn**, so one click is
  enough. The count is the number of files it will add.
- Each missing file goes to the path its import resolves to. The files those import go where their
  `@/` imports resolve to.
- **It never replaces a file.** A file already in the project, such as the owner's own
  `src/lib/utils.ts`, is kept and used.
- Adding is one undo step and goes through the same limits as an upload. If a limit refuses it,
  nothing is added and the notice shows the reason.
- The result is announced like an upload's: the files that were added.
- The notice names coss, because other libraries use the same paths. An owner who uses their own
  `components/ui` files uploads those instead, and the notice goes away.
- The copy is a separate file that the editor downloads only when an unresolved import starts with
  an alias. If the download fails, the notice says so and offers to try again.

## The coss theme

coss's components are styled with Tailwind 4 and coss's own colour names. Without them they render
unstyled.

- When the notice is shown and no CSS file in the project contains `@import "tailwindcss"`, it also
  has a checkbox, on by default: **Also add coss's theme (src/index.css)**. Its help text says: "If
  your app has its own Tailwind stylesheet, upload that instead."
- The same offer appears on its own, as **Add coss's theme**, when the project already holds a file
  whose text is identical to the editor's copy of a coss `ui` file, but no Tailwind stylesheet.
- The file is coss's stylesheet from the pinned commit, light and dark tokens included, without its
  `@source` lines and without the font lines that refer to themselves.
- It's added as `index.css` in the folder that `@/` points to. If that path is taken, it's added as
  `coss.css` there; if both are taken, the theme isn't offered.
- If the Tailwind setting is `off`, the notice says that coss needs it on, and where to change it.
- The theme is never added without the owner's click, and existing stylesheets aren't changed.

## Telling particles apart

Every coss particle exports a component called `Particle`. When two or more components in the
project share a name, the layers panel and its component picker add the file's name:
`Particle (p-accordion-1)`. A name used once is shown as it is today. Exports already give clashing
imports different names and don't change.

## What must not change

1. **The sandbox and the Content Security Policies.** The new packages are the app's own files,
   served from `/assets/`, and load under today's policies. Uploaded code still can't reach the
   network.
2. **What the export writes** for any project.
3. **The API's limits.** Uploaded code still never runs on the server, and no package's types are
   added there.
4. **The preview's starting size.** Its 150 kB budget still covers everything it loads for a
   project that uses none of these packages.
5. **The editor's starting size.** The coss copy and the preview's packages aren't in it.

`spec/SPEC-editor-design.md` says the preview contains no Base UI code. From this spec on, that
means the code the preview loads for every project. The editor's own `src/ui` still never reaches
the preview.

## Success criteria

1. An e2e test starts with an empty project, pastes coss's `p-accordion-1` as its site gives it,
   clicks the button in the notice, places the particle, and sees "What is Base UI?" in the preview,
   styled, with no placeholder or error. In clean preview, clicking a closed item opens it.
2. A test loads every file in the coss copy through the real analyzer and preview loader. Each one
   evaluates without an error, except `calendar`, which reports `@daypicker/react` as a package the
   preview doesn't have.
3. The visual parity check covers a new fixture screen built from coss components, at the same 0.1%
   limit as the other screens. The markup parity test covers it too.
4. A project that imports none of the packages fetches none of them, and one that imports only
   `clsx` fetches only `clsx`. A browser test checks the requests.
5. When a package's request fails, a component that doesn't use it still renders, and one that does
   shows an error naming the package.
6. No path that exists in the project is changed by the notice's button, and one undo removes
   everything the button added.
7. The budgets in CONSTRAINTS.md pass, including the new one for preview packages.
8. axe finds nothing critical or serious with the notice showing.

## Evidence

A throwaway spike on 23 December 2026 put these packages into the real preview frame, with coss at
the pinned commit:

| Measured                                             | Result                                                    |
| ---------------------------------------------------- | --------------------------------------------------------- |
| coss particles whose packages are all on the list    | 473 of 531                                                |
| First particle of 51 component families              | 50 rendered with no error; `breadcrumb` needs `next/link` |
| `dialog` particle in clean preview                   | opens                                                     |
| All the preview's JS with every package, gzipped     | 455 kB (103 kB before)                                    |
| Of that, the whole `lucide-react` icon set           | 143 kB                                                    |
| Accordion with its 2 coss files: packages, then load | 90 ms, 125 ms in total (local server)                     |
| Analyzing all the coss files at once                 | 1.5 s, a 3.7 MB reply (local server)                      |

Most of the particles left out use the date picker (34) or `next/link` (16).

## Known limits

- **Props of coss components.** The analyzer has no types for outside packages, so a coss component
  typed from Base UI, such as `Accordion`, shows "No props" when placed by itself. Particles take no
  props, so they aren't affected. Loading those types would work against the open memory limit
  issues (#92, #109).
- **Parts on their own.** Adding a coss file puts each of its parts in the library. Some, such as
  `AccordionItem`, only work inside their parent and show an error box when placed alone.
- **Versions.** The preview uses its own package versions. An app on others can look different.
- **Remote images.** A particle that loads a photo from the web shows its fallback, because the
  preview can't reach the network.

## Assumptions

- The owner uses the coss ui site's code as it is given there, with `@/` imports.
- coss's files stay at the commit ADR-0009 pins. Updating them is a deliberate change.
- The work lands on `develop` and ships when the owner opens a release (Gate 2).

## Out of scope

- Other packages: `next/link`, `date-fns`, `@daypicker/react`, `zod`, `@tanstack/react-table`,
  `@remixicon/react`, and any package the owner names.
- Browsing or searching coss particles inside the editor, or fetching them from the coss site.
- Reading props from package types.
- Updating coss files that are already in a project.
