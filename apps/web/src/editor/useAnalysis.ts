import { useEffect, useState } from 'react';
import type { PathAlias, ProjectFile } from '@screen-compiler/shared';
import { analyze, type AnalyzeInput, type AnalyzeResult } from '../api/client.ts';
import { createAnalysisQueue } from '../api/analysisQueue.ts';
import type { EditorStore } from '../project/store.ts';

export interface AnalysisStatus {
  /** The API has a newer contract: the owner must reload. Lasts until the page reloads. */
  outdated: boolean;
  /** Why the latest analysis failed, or null. Cleared by the next one that works. */
  error: string | null;
}

const sameAliases = (a: PathAlias[], b: PathAlias[]) =>
  a.length === b.length &&
  a.every((x, i) => x.prefix === b[i]?.prefix && x.target === b[i]?.target);

/**
 * Sends the project's files and aliases to the API whenever either changes, one analysis at a
 * time, and stores the latest result in the editor store for the other panels.
 */
export function useAnalysis(
  store: EditorStore,
  run: (input: AnalyzeInput) => Promise<AnalyzeResult> = analyze,
): AnalysisStatus {
  const [status, setStatus] = useState<AnalysisStatus>({ outdated: false, error: null });

  useEffect(() => {
    let live = true;
    const queue = createAnalysisQueue<AnalyzeInput, AnalyzeResult>({
      run,
      onResult(result) {
        if (!live) return;
        if (result.status === 'ok') {
          store.setAnalysis(result.response);
          setStatus((s) => (s.error === null ? s : { ...s, error: null }));
        } else if (result.status === 'outdated') {
          setStatus((s) => ({ ...s, outdated: true }));
        } else {
          setStatus((s) => ({ ...s, error: result.message }));
        }
      },
      onError(error) {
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
  }, [store, run]);

  return status;
}
