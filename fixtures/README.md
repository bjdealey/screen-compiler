# Fixtures

Sample inputs that the analyzer, export, parity and end-to-end checks all run against
(`spec/SPEC.md`, Success Criteria 1 and 2).

`fixtures/components` is what the owner would upload as a folder named `components` into the
default components folder, so each file's app path is `src/components/` plus its path under
`fixtures/components`. The `@/` alias maps to `src/`, so `@/components/lib/greet` is
`src/components/lib/greet.ts`.

`fixtures/screens` holds screens built from these components, one `Screen` JSON file each
(`controls`, `cards`, `slots`, `outside-package`). Together they use every component except `Broken`
and `Schedule`, which can't be exported without type errors. The compile test type-checks each
screen's export. `fixtures/app` is a small Vite app for the visual check (see below). `fixtures/` is outside `tsconfig.json`'s `include`.
`fixtures/components/Broken.tsx` has a deliberate syntax error, so ESLint and Prettier ignore it,
and so does `fixtures/components/styles/tailwind.css` for Prettier (it keeps the double quotes in
`@import "tailwindcss"`).

## The 50-file fixture

`fixtures/large` is a small shop-admin component library of 50 source and CSS files, uploaded the
same way as `fixtures/components`. `e2e/api.spec.ts` times `/api/analyze` on it. It analyzes with
no diagnostics or problems (`e2e/support/fixtures.test.ts`). Keep it at 50 files, or the time
budget measures something else.

## The fixture app

`fixtures/app` is a minimal Vite React app that shows one exported fixture screen, picked by
`/?screen=<ComponentName>`, such as `/?screen=CardsScreen`. `node fixtures/app/build.mjs` copies
`fixtures/components` to `fixtures/app/src/components`, writes each fixture screen's export (the
file `/api/export` writes) to `fixtures/app/src/screens`, and builds them with Vite into
`fixtures/app/dist`. Both source folders and `dist` are ignored by git, ESLint and Prettier. The app imports the
fixtures' global CSS and Tailwind stylesheet the way an owner's app would.

`e2e/parity.spec.ts` builds the app and compares each screen's screenshot with the editor's clean
preview at the same frame size (at most 0.1% of pixels may differ). The `outside-package` screen
isn't compared: its preview draws a placeholder for `date-fns`, which the markup parity test covers
with a stand-in.

## The coss fixture

`fixtures/coss` is a project of its own, because coss's theme restyles the whole page. `components`
holds particles as coss's site gives them (MIT, see `LICENSE`), and `screen.json` places them.
`fixture.ts` adds the coss files they import and the theme, from the editor's own copy, as the
library's button does. `build.mjs` builds its export as a second app, `fixtures/app/coss`, served at
`/coss/index.html`. The markup and visual parity checks and the export's type check all use it.

## How to read the tables

- **Kind** is the prop's kind from the spec. **Req** is `yes` for a required prop.
- **Default** is the default in the parameter list (`default`). **Built** is the value the
  analyzer builds from the type (`typeDefault`). `-` means none.
- **Needs value** marks a required prop with neither, which adds `REQUIRED_PROP_NEEDS_VALUE`.
- Every component has `unresolvedImports: []` and no problems, unless its entry says otherwise.
- Props appear in declaration order. Node-like `children` is not listed as a prop.
- Every component has the JSDoc comment above it as its `description`. Props declared as
  interface members carry their JSDoc as `description`. Props typed inline, in `Slots.tsx` and
  `Multi.tsx`, and `Pill`'s, have none.

## Components

### `Button.tsx` (`src/components/Button.tsx`)

Named export, typed `FC<ButtonProps>`, with defaults in the parameter list. Imports the plain
CSS file `Button.css`.

Component `Button` (named), children `none`.

| Prop         | Req | Kind       | Options                          | Default     | Built     |
| ------------ | --- | ---------- | -------------------------------- | ----------- | --------- |
| `label`      | yes | `string`   |                                  | -           | `"label"` |
| `variant`    | no  | `enum`     | `primary`, `secondary`, `danger` | `"primary"` | -         |
| `size`       | no  | `enum`     | `sm`, `md`, `lg`                 | `"md"`      | -         |
| `disabled`   | no  | `boolean`  |                                  | `false`     | -         |
| `badgeCount` | no  | `number`   |                                  | -           | -         |
| `onPress`    | no  | `function` |                                  | -           | -         |

Optional props have no built default. A new instance starts with `label` set to `"label"`.

### `Card.tsx` (`src/components/Card.tsx`)

Default export of a function whose props interface is not exported. Imports the CSS module
`Card.module.css`.

Component `Card` (default, so `importKind: 'default'`), children `required`.

| Prop        | Req | Kind      | Options   | Default | Built     |
| ----------- | --- | --------- | --------- | ------- | --------- |
| `title`     | yes | `string`  |           | -       | `"title"` |
| `padded`    | no  | `boolean` |           | `true`  | -         |
| `elevation` | no  | `enum`    | `0, 1, 2` | `1`     | -         |
| `footer`    | no  | `node`    |           | -       | -         |

`children` is `ReactNode`, so it is a drop zone.

### `Counter.tsx` (`src/components/Counter.tsx`)

`forwardRef`. Component `Counter` (named), children `none`.

| Prop     | Req | Kind       | Options | Default | Built                           |
| -------- | --- | ---------- | ------- | ------- | ------------------------------- |
| `start`  | yes | `number`   |         | -       | `0`                             |
| `step`   | no  | `number`   |         | `1`     | -                               |
| `format` | yes | `function` |         | -       | a function returning `"format"` |
| `label`  | no  | `string`   |         | -       | -                               |

`format` returns a `string`, so its built value is a function that returns the built string: a
function with `returns` set to the string `"format"` and `isAsync` unset.

### `Tag.tsx` (`src/components/Tag.tsx`)

Two `memo` components, one wrapping a named function and one an arrow function. Both are named
exports and have `children` `none`.

`Tag`:

| Prop   | Req | Kind      | Options                   | Default     | Built    |
| ------ | --- | --------- | ------------------------- | ----------- | -------- |
| `text` | yes | `string`  |                           | -           | `"text"` |
| `tone` | no  | `enum`    | `neutral`, `info`, `warn` | `"neutral"` | -        |
| `icon` | no  | `element` |                           | -           | -        |

`Pill` (its props have no JSDoc):

| Prop   | Req | Kind     | Options | Default | Built    |
| ------ | --- | -------- | ------- | ------- | -------- |
| `text` | yes | `string` |         | -       | `"text"` |

### `Profile.tsx` (`src/components/Profile.tsx`)

Named export with a required object, array, element and value-returning function prop. Component
`Profile` (named), children `none`.

| Prop       | Req | Kind       | Options | Default | Built                                                                     |
| ---------- | --- | ---------- | ------- | ------- | ------------------------------------------------------------------------- |
| `user`     | yes | `json`     |         | -       | `{ "name": "name", "age": 0, "address": { "city": "city", "tags": [] } }` |
| `scores`   | yes | `json`     |         | -       | `[]`                                                                      |
| `badge`    | yes | `element`  |         | -       | an empty fragment, `<></>`                                                |
| `onSelect` | yes | `function` |         | -       | an `async` function returning `false`                                     |
| `meta`     | no  | `json`     |         | -       | -                                                                         |
| `summary`  | no  | `json`     |         | -       | -                                                                         |

`summary` is a union of `number` and `string[]`, so it is `json`. Its built value, if the
analyzer builds one for an optional prop, is not checked.

### `Schedule.tsx` (`src/components/Schedule.tsx`)

Props the analyzer can't write as literals. Also exports the TypeScript `enum` `Status`, which is
not a component. Component `Schedule` (named), children `none`.

| Prop     | Req | Kind          | Options | Default      | Built | Needs value |
| -------- | --- | ------------- | ------- | ------------ | ----- | ----------- |
| `status` | yes | `unsupported` |         | -            | -     | yes         |
| `start`  | yes | `unsupported` |         | -            | -     | yes         |
| `window` | yes | `unsupported` |         | -            | -     | yes         |
| `end`    | no  | `unsupported` |         | -            | -     | no          |
| `name`   | no  | `string`      |         | `"Schedule"` | -     | no          |

`window` is an object holding `Date`s, so it is `unsupported`, not `json`. `Schedule` has three
`REQUIRED_PROP_NEEDS_VALUE` problems, for `status`, `start` and `window`.

### `Slots.tsx` (`src/components/Slots.tsx`)

Every kind of `children`. All four are named exports.

| Component    | `children`                  | Props                                                                                                            |
| ------------ | --------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `Stack`      | `optional` (`ReactNode`)    | none                                                                                                             |
| `Frame`      | `required` (`ReactElement`) | `title?: string`                                                                                                 |
| `Wrapper`    | `required` (`JSX.Element`)  | none                                                                                                             |
| `RenderList` | `none` (render function)    | `items` (`json`, required, built `[]`), `children` (`function`, required, built a function returning empty text) |

For `RenderList`, `children` is not node-like, so it is an ordinary `function` prop listed after
`items`, and the drop zone is absent. `Frame.title` is an optional `string` with no default.

### `Multi.tsx` (`src/components/Multi.tsx`)

Several exports in one file, some of which are not components.

- Not components, and not listed: `NOT_A_COMPONENT` and `notAComponent`.
- `Alpha` (named, children `none`): `text` (required `string`, built `"text"`).
- `Beta` (named, children `optional`): `note` (optional `string`, default `"none"`).
- `Divider` (named, children `none`): no props, and no problems.
- `Gamma` (default export, `importKind: 'default'`, children `none`): `count` (required
  `number`, built `0`). Its name is the function's name, not the file's.

### `Avatar.tsx` (`src/components/Avatar.tsx`)

Imports an image, `assets/avatar.svg`, which is also used from `styles/global.css`. Component
`Avatar` (named, children `none`): `alt` (required `string`, built `"alt"`) and `size` (optional
`number`, default `48`).

### `Heading.tsx` (`src/components/Heading.tsx`)

Relies on global CSS (`styles/global.css`), which loads the font `assets/fixture-sans.woff2`.
Component `Heading` (named, children `none`): `text` (required `string`, built `"text"`) and
`level` (optional `enum`, options `1, 2, 3`, default `1`).

### `Banner.tsx` (`src/components/Banner.tsx`)

Tailwind classes, including the `brand` colour from `styles/tailwind.css`'s `@theme`, and
`h-screen`. Component `Banner` (named, children `none`): `message` (required `string`, built
`"message"`) and `tall` (optional `boolean`, default `false`).

### `Greeting.tsx` (`src/components/Greeting.tsx`)

Imports `@/components/lib/greet`, which resolves to `src/components/lib/greet.ts`. Component
`Greeting` (named, children `none`): `name` (required `string`, built `"name"`).

### `Chart.tsx` (`src/components/Chart.tsx`)

Imports the outside package `date-fns`, so its `unresolvedImports` is `["date-fns"]` and it has an
`UNRESOLVED_IMPORT` problem for `date-fns`. It renders as a labelled placeholder. Component `Chart`
(named, children `none`): `values` (required `json`, built `[]`) and `active` (optional
`boolean`, default `false`).

### `TypeOnly.tsx` (`src/components/TypeOnly.tsx`)

Only does `import type` from `date-fns`, so it has no unresolved imports and renders normally.
Component `TypeOnly` (named, children `none`): `text` (required `string`, built `"text"`).

### `Broken.tsx` (`src/components/Broken.tsx`)

A syntax error (a `<div>` closed by `</span>`). The analyzer reports it as a diagnostic on this
file and a `SOURCE_ERROR` problem, and finds no usable props. It does not stop the other files
from being analyzed. ESLint and Prettier ignore it.

### Files that are not components

| File                        | App path                                   | What it is                                                |
| --------------------------- | ------------------------------------------ | --------------------------------------------------------- |
| `Button.css`                | `src/components/Button.css`                | Plain CSS, imported by `Button.tsx`                       |
| `Card.module.css`           | `src/components/Card.module.css`           | CSS module, imported by `Card.tsx`                        |
| `lib/greet.ts`              | `src/components/lib/greet.ts`              | A helper reached through the `@/` alias                   |
| `styles/global.css`         | `src/components/styles/global.css`         | Global CSS: a font face, `url()` to an image and the font |
| `styles/tailwind.css`       | `src/components/styles/tailwind.css`       | `@import "tailwindcss"` and `@theme { --color-brand }`    |
| `assets/avatar.svg`         | `src/components/assets/avatar.svg`         | An image                                                  |
| `assets/fixture-sans.woff2` | `src/components/assets/fixture-sans.woff2` | A font (a small stand-in, see below)                      |

With the `auto` global stylesheet setting, no uploaded file imports `styles/global.css` or
`styles/tailwind.css`, so `styles/global.css` is a global stylesheet, and `styles/tailwind.css`
is given to Tailwind instead of being added as plain CSS. `Button.css` and `Card.module.css`
are applied when their component is first required.

`fixture-sans.woff2` has a valid WOFF2 signature but isn't a usable font, so the browser falls
back to the system font in both the preview and the exported app. That keeps the parity checks
steady, and the file still goes through the upload and `url()` replacement.

## What each success criterion needs

- **Criterion 1** (named and default exports, `FC`, `forwardRef`, `memo`, every prop kind,
  parameter defaults, JSDoc, a required object, array, element and function): `Button`, `Card`,
  `Counter`, `Tag`, `Profile`, `Schedule`, `Slots`, `Multi`.
- **Criterion 2, placeholder and type-only:** `Chart` and `TypeOnly`.
- **Criterion 2, everything else renders:** global CSS (`Heading`), a CSS module (`Card`),
  Tailwind with an `@theme` colour (`Banner`), an image (`Avatar`), a font (`Heading`, through
  `global.css`) and an `@/` alias import (`Greeting`).
