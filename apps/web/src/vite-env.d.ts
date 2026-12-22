/// <reference types="vite/client" />

/** The commit this bundle was built from (see scripts/release.mjs). */
declare const __RELEASE__: string;
/** The environment it was built for: production, staging or development. */
declare const __ENVIRONMENT__: string;

// The Tailwind browser build has no types: it runs when it is imported and exports nothing.
declare module '@tailwindcss/browser';
