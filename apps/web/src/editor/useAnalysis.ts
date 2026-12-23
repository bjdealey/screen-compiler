import { useCallback, useEffect, useState } from 'react';
import type { PathAlias, ProjectFile } from '@screen-compiler/shared';
import { analyze, type AnalyzeInput, type AnalyzeResult } from '../api/client.ts';
import { createAnalysisQueue } from '../api/analysisQueue.ts';
import type { Persistence } from '../project/persistence.ts';
import type { EditorStore } from '../project/store.ts';
import type { DroppedProp } from '../project/reconcile.ts';
import { analysisKey } from '../project/storage.ts';
import { reportError } from '../sentry.ts';

export interface AnalysisStatus {
  /** The API has a newer contract: the owner must reload. Lasts until the page reloads. */
  outdated: boolean;
  /** Why the latest analysis failed, or null. Cleared by the next one that works. */
  error: string | null;
  /** Props the latest analyses took off instances, until the owner dismisses the list. */
  dropped: DroppedProp[];
  dismissDropped: () => void;
}

const sameAliases = (a: PathAlias[], b: PathAlias[]) =>
  a.length === b.length &&
  a.every((x, i) => x.prefix === b[i]?.prefix && x.target === b[i]?.target);

/**
 * Asks the cache first. The cache is a shortcut: when it can't be read, or the browser can't
 * make the key, the API is asked as usual.
 */
function withCache(
  run: (input: AnalyzeInput) => Promise<AnalyzeResult>,
  { analysisCache, release }: Pick<Persistence, 'analysisCache' | 'release'>,
): (input: AnalyzeInput) => Promise<AnalyzeResult> {
  return async (input) => {
    let key: string;
    try {
      key = await analysisKey(release, input);
    } catch (error) {
      reportError('The analysis cache key could not be made.', error);
      return run(input);
    }
    const cached = await analysisCache.read(key);
    if (cached) return { status: 'ok', response: cached };
    const result = await run(input);
    if (result.status === 'ok') void analysisCache.write(key, result.response);
    return result;
  };
}

/**
 * Sends the project's files and aliases to the API whenever either changes, one analysis at a
 * time, and stores the latest result in the editor store for the other panels. With
 * `persistence`, an analysis saved for exactly these files is reused, and each new one is saved.
 */
export function useAnalysis(
  store: EditorStore,
  run: (input: AnalyzeInput) => Promise<AnalyzeResult> = analyze,
  persistence?: Persistence,
): AnalysisStatus {
  const [status, setStatus] = useState<Pick<AnalysisStatus, 'outdated' | 'error' | 'dropped'>>({
    outdated: false,
    error: null,
    dropped: [],
  });
  const dismissDropped = useCallback(() => setStatus((s) => ({ ...s, dropped: [] })), []);

  useEffect(() => {
    let live = true;
    const queue = createAnalysisQueue<AnalyzeInput, AnalyzeResult>({
      run: persistence ? withCache(run, persistence) : run,
      onResult(result, input) {
        if (!live) return;
        if (result.status === 'ok') {
          // Reconcile only against an analysis of the files that are there now.
          if (input.files === store.getState().project.files) {
            const applied = store.applyAnalysis(result.response);
            const dropped = applied.ok ? applied.dropped : [];
            setStatus((s) => ({
              ...s,
              error: null,
              dropped: dropped.length > 0 ? [...s.dropped, ...dropped] : s.dropped,
            }));
          } else {
            store.setAnalysis(result.response);
            setStatus((s) => (s.error === null ? s : { ...s, error: null }));
          }
        } else if (result.status === 'outdated') {
          setStatus((s) => ({ ...s, outdated: true }));
        } else {
          setStatus((s) => ({ ...s, error: result.message }));
        }
      },
      onError(error) {
        reportError('The analysis failed unexpectedly.', error);
        if (!live) return;
        const message = error instanceof Error ? error.message : 'The analysis failed.';
        setStatus((s) => ({ ...s, error: message }));
      },
    });

    let files: ProjectFile[] = [];
    let aliases: PathAlias[] = [];
    const check = () => {
      const { project } = store.getState();
      const nextAliases = project.settings.aliases;
      if (project.files === files && sameAliases(nextAliases, aliases)) return;
      files = project.files;
      aliases = nextAliases;
      queue.submit({ files, settings: { aliases } });
    };

    // Files that are already there (a project opened before this ran) are analysed at once.
    if (store.getState().project.files.length > 0) check();
    else {
      files = store.getState().project.files;
      aliases = store.getState().project.settings.aliases;
    }
    const stop = store.subscribe(check);
    return () => {
      live = false;
      stop();
    };
  }, [store, run, persistence]);

  return { ...status, dismissDropped };
}
