import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** The pages the editor build must hold: the editor and the sandboxed preview frame. */
const WEB_PAGES = ['index.html', 'preview.html'];

export interface ReadinessChecks {
  /** The editor build exists. */
  webDist: boolean;
  /** All the workers have, at some point since startup, been ready after a warm-up analysis. */
  workers: boolean;
}

export interface ReadinessOptions {
  webDist?: string;
  pool?: { readonly warm: boolean };
}

/**
 * What /healthz checks. It only looks, so it answers at once. `workers` stays true once it has
 * been true: each worker is replaced after its job, and the pool isn't warm while the
 * replacement loads.
 */
export function readiness({ webDist, pool }: ReadinessOptions): () => ReadinessChecks {
  let warmedUp = false;
  return () => {
    warmedUp ||= pool?.warm ?? false;
    return {
      webDist: webDist !== undefined && WEB_PAGES.every((page) => existsSync(join(webDist, page))),
      workers: warmedUp,
    };
  };
}
