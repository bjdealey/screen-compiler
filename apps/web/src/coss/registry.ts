import { reportError } from '../sentry.ts';
import registryUrl from './registry.json?url';

// The editor's copy of coss ui's files (ADR-0010), written by scripts/vendor-coss.mjs. It is
// fetched only when a project might need it, so nothing may import registry.json as a module.

/** "ui/accordion.tsx", "lib/utils.ts" or "hooks/use-media-query.ts". */
export type CossKey = string;

export interface CossRegistry {
  commit: string;
  /** The stylesheet the components need. */
  theme: string;
  files: Record<CossKey, { content: string; imports: CossKey[] }>;
}

function isRegistry(value: unknown): value is CossRegistry {
  if (typeof value !== 'object' || value === null) return false;
  const { commit, theme, files } = value as Record<string, unknown>;
  return (
    typeof commit === 'string' &&
    typeof theme === 'string' &&
    typeof files === 'object' &&
    files !== null &&
    Object.values(files).every(
      (file: Record<string, unknown> | null) =>
        typeof file?.content === 'string' && Array.isArray(file.imports),
    )
  );
}

/**
 * Why the copy isn't there: `failed` can be tried again. `outdated` means the server answered with
 * something else, which is what a tab left open across a release gets.
 */
export type RegistryResult =
  { ok: true; registry: CossRegistry } | { ok: false; reason: 'failed' | 'outdated' };

/** What a download that fails reports: fixed, with no URL, status or body. */
export const REGISTRY_FAILURE = 'The coss registry could not be downloaded.';

/**
 * A download the owner can try again. It is reported, so a copy that keeps failing is seen; an
 * outdated tab is not, as it is expected after each release.
 */
function failed(cause?: unknown): RegistryResult {
  reportError(REGISTRY_FAILURE, cause);
  return { ok: false, reason: 'failed' };
}

async function download(url: string, fetcher: typeof fetch): Promise<RegistryResult> {
  let response: Response;
  let text: string;
  try {
    response = await fetcher(url);
    text = await response.text();
  } catch (error) {
    return failed(error);
  }
  if (response.status >= 500 || response.status === 429) return failed();
  try {
    const parsed: unknown = JSON.parse(text);
    if (response.ok && isRegistry(parsed)) return { ok: true, registry: parsed };
  } catch {
    // Not JSON: the page the server gives for a file it doesn't have.
  }
  return { ok: false, reason: 'outdated' };
}

/** Fetches the copy once. A failure isn't kept, so the next call tries again. */
export function createRegistryLoader(
  fetcher: typeof fetch = (...args) => fetch(...args),
  url: string = registryUrl,
): () => Promise<RegistryResult> {
  let pending: Promise<RegistryResult> | null = null;
  return () => {
    pending ??= download(url, fetcher).then((result) => {
      if (!result.ok) pending = null;
      return result;
    });
    return pending;
  };
}

export const loadCossRegistry = createRegistryLoader();
