import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { release } from '../../scripts/release.ts';

// Source maps are "hidden": built, but not linked from the JS. The build script then gives each
// file a Sentry debug ID (`sentry-cli sourcemaps inject`, which needs no token). release.yml
// uploads the maps for production, ci.yml's sentry-staging job for develop. The same build runs
// in CI and on Railway, so the IDs match (scripts/sentry-staging.mjs sets what Railway sets).
const current = release();

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    sourcemap: 'hidden',
    // The manifest lets scripts/bundle-size.mjs follow every chunk /preview.html can load.
    manifest: true,
    // Two entries: the editor, and the sandboxed frame that runs the owner's components.
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        preview: resolve(import.meta.dirname, 'preview.html'),
      },
      output: {
        codeSplitting: {
          groups: [
            // Both pages load React, so it stays apart from the packages below, which import it.
            {
              name: 'react',
              test: /[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
              priority: 2,
            },
            // The preview loads each Base UI part on demand (src/preview/packageLoaders.ts). Without
            // this, what the parts share becomes some hundred files of a few lines each.
            {
              name: 'base-ui',
              test: /[\\/]node_modules[\\/]@(?:base-ui|floating-ui)[\\/]/,
              priority: 1,
              minShareCount: 2,
              entriesAware: true,
              entriesAwareMergeThreshold: 10_000,
            },
          ],
        },
      },
    },
  },
  define: {
    __RELEASE__: JSON.stringify(current.sha),
    __ENVIRONMENT__: JSON.stringify(current.environment),
  },
  server: { proxy: { '/api': 'http://localhost:3000', '/healthz': 'http://localhost:3000' } },
});
