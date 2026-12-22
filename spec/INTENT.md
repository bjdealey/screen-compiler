# Intent: Screen Compiler

Confirmed with the owner in the Define interview on 22 December 2026.

|                  |                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Name**         | `screen-compiler` (repo), shown as **Screen Compiler**                                                                                                                                                                                                                                                                                                                                                 |
| **Platforms**    | `web` and `api` (Milestone 1)                                                                                                                                                                                                                                                                                                                                                                          |
| **Outcome**      | A web tool. The owner uploads their React `.tsx` components, arranges them into screens on a canvas (rows, columns and nested groups), sets each component's props, sees the screen live, and exports each screen as a `.tsx` file that imports their components.                                                                                                                                      |
| **User**         | The owner, building screens for their own apps. No sign-up.                                                                                                                                                                                                                                                                                                                                            |
| **Why now**      | It's the factory's Milestone 1 pilot, and it speeds up building the screens for the owner's next apps.                                                                                                                                                                                                                                                                                                 |
| **Success**      | The owner builds a real screen for one of their apps in a few minutes. The exported files drop into the app, compile, and look the same as the preview, first time.                                                                                                                                                                                                                                    |
| **Constraint**   | One export target: React for the web (a Vite or Electron app). The owner's work stays in their browser, plus a project file they can download and open again; the server keeps nothing of theirs. Components must be self-contained (importing only React and each other); one that imports another package shows a placeholder in the preview. The build-out costs at most 30% of a week's allowance. |
| **Out of scope** | React Native or Expo export, and mobile or desktop apps (later milestones). Accounts and server storage. Importing components from GitHub. Describing a screen in words (AI). Free x/y positioning, which exports messy code.                                                                                                                                                                          |

## Interview answers

1. **User:** just the owner, for their own apps. No sign-up, one workspace.
2. **Building a screen:** a visual editor. Drag components onto a canvas, arrange them, set their props, and see a live preview.
3. **Components in:** upload or paste `.tsx` files in the browser; the tool reads each component's props from its TypeScript types.
4. **Export target:** React for the web: `.tsx` screens for a Vite or Electron app. React Native (Expo) is a later milestone.
5. **What makes it worth using:** a real screen, fast. Build it in minutes, export, drop it into the app; it compiles and matches the preview.
6. **Storage:** in the browser, plus a downloadable project file. The server stores nothing, so no sign-in is needed even at a public address.
7. **Name:** `screen-compiler`, shown as "Screen Compiler".

## Answers given while writing the spec

8. **Styling** (asked at Define step 4, 22 December 2026). Besides React and each other, the
   owner's components rely on plain `.css` files, CSS modules, Tailwind classes and inline
   styles. So V1 widens "self-contained" to cover these: components may import their own `.ts`
   helpers, CSS, CSS modules, images and fonts, and may use Tailwind 4 classes. An import of
   any other package still shows a placeholder.

9. **Budget** (asked at Define step 10, 22 December 2026). The full plan is 45 issues,
   about 274 agent calls, roughly 43% of a week's allowance against the intent's 30% cap.
   Reaching 30% would cut storage, uploads, canvas drag-and-drop and the safety work. The
   owner chose to keep the whole plan and raise the cap for this product to about 45%, built
   over two Build runs.

## Assumptions made without asking

- Screens are laid out as rows, columns and nested groups (flex layout), not free positioning, so the exported code is ordinary JSX.
- An exported screen imports each component from the path it was uploaded with, so the files drop into the app beside those components.
- The API does the work that's heavy or awkward in the browser (reading props from TypeScript, building the export) and keeps nothing between requests.
