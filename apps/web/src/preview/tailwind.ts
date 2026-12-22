// The Tailwind 4 runtime. Importing it starts it: it watches the document for
// `<style type="text/tailwindcss">` elements and for the classes in use, and writes the CSS they
// need. `styles.ts` imports this file dynamically, only for a project that has Tailwind on, so
// the runtime is a separate chunk and the preview's own entry never loads it.
import '@tailwindcss/browser';

// The runtime ends its evaluation with `document.head.append(sheet)`, and this line runs right
// after it with nothing in between, so the last element of the head is the runtime's own sheet.
// `styles.ts` moves exactly this element, instead of guessing which `<style>` is the runtime's.
export const sheet = document.head.lastElementChild;
