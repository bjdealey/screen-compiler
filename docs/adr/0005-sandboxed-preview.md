# ADR-0005: Run uploaded components only in a sandboxed iframe

## Status

Accepted (at Gate 1)

## Date

2026-12-22

## Context

The live preview has to execute the owner's components. That code is untrusted from the
editor's point of view. A project file could come from anywhere, and a component could do
anything with the page it runs in: read IndexedDB, rewrite the editor, or send data away.
The preview also has to look exactly like the export (SPEC.md, success criterion 6).

## Decision

- Uploaded code runs only in `<iframe src="/preview.html" sandbox="allow-scripts">`, without
  `allow-same-origin`. That gives the frame an opaque origin, so it can't touch the editor's
  storage, cookies or DOM.
- `/preview.html` is also served with `Content-Security-Policy: sandbox allow-scripts`, so it's
  sandboxed even when it's opened directly.
- Only `/preview.html` allows `unsafe-eval`. Its policy has `connect-src 'none'`, so
  components can't make network requests.
- **Navigation:** the sandbox doesn't stop a component navigating its own frame to another
  site. The editor expects exactly one `load` event per frame. On a second one, it stops
  posting to that frame, removes it, and makes a new one. It also accepts only messages whose
  origin is `"null"`.
- **A fresh frame for every analysis,** so nothing an earlier version of the components left
  behind can affect the preview: timers, listeners, DOM changes or the Tailwind runtime.
- The editor and the frame talk only through the versioned `postMessage` protocol in
  `spec/interfaces.md`. Each side checks `event.source` and parses every message with zod.
- The API compiles modules to CommonJS. The frame's loader evaluates them with
  `new Function(require, module, exports)` and resolves `require` from the table the API
  returned.
- **Frame size:** the frame is the screen's viewport, at the screen's frame size, so `100vh`
  means what it does on the device. Taller content scrolls inside the frame.
- **Selecting and dragging** happen in an editor overlay, using node rectangles the frame
  reports relative to its viewport, after every render and every scroll. A frame wider than
  the canvas is scaled, and the overlay uses the same scale.

## Alternatives Considered

### Render components directly in the editor's page

- Pros: simplest, and drag and drop needs no overlay.
- Cons: any component, or any project file someone sends the owner, gets full access to the
  editor. Global CSS from the components would restyle the editor.
- Rejected: the isolation is worth the overlay.

### A separate origin (a subdomain) for the preview

- Pros: a real origin, with fewer CORS quirks for module scripts.
- Cons: a second domain to configure, on staging and production.
- Rejected: the opaque origin gives the same isolation with one service. The only cost is
  `Access-Control-Allow-Origin: *` on the static assets the frame loads.

## Consequences

- Edit mode wraps each instance in a `display: contents` span, which leaves layout alone.
  Clean mode renders without the wrappers, and that render is what the parity test compares.
  A component whose CSS relies on direct-child selectors may look different in edit mode
  only.
- An infinite loop in a component can freeze the frame, and in some browsers the editor too.
  This is accepted for V1, since the code is the owner's own.
- **A remaining gap:** a `render` message posted between a frame navigating away and its
  `load` event firing can reach the other site. It holds the screen's layout tree, not the
  components' code, which only goes in the `load` message after a `ready` from an opaque
  origin. This is accepted for V1.
