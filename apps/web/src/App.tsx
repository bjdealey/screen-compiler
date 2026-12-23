import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Project } from '@screen-compiler/shared';
import { EditorShell } from './editor/EditorShell.tsx';
import { UnreadableProject } from './editor/UnreadableProject.tsx';
import { useTabState } from './editor/usePersistenceState.ts';
import type { Persistence } from './project/persistence.ts';
import type { LoadResult } from './project/storage.ts';
import { newProject, startNewProject } from './project/projectFileActions.ts';
import { createEditorStore, type EditorStore } from './project/store.ts';
import { whenSettled } from './project/tabLock.ts';

export interface AppProps {
  /**
   * What the editor keeps in the browser. Without it the editor starts at once with an empty
   * project and saves nothing (tests); `main.tsx` passes the real one.
   */
  persistence?: Persistence;
}

type Unreadable = Extract<LoadResult, { status: 'unreadable' }>;

type Session =
  | { kind: 'loading' }
  /** The saved project can't be read; the owner decides what happens to it. */
  | { kind: 'unreadable'; result: Unreadable }
  | { kind: 'editing'; store: EditorStore };

/** What to show for what was found in storage. */
function sessionFor(result: LoadResult): Session {
  if (result.status === 'unreadable') return { kind: 'unreadable', result };
  // Nothing saved, or storage that can't be read (the shell warns that nothing is being saved):
  // start with an empty project.
  const project = result.status === 'ok' ? result.project : newProject();
  return { kind: 'editing', store: createEditorStore(project) };
}

export function App({ persistence }: AppProps) {
  const [session, setSession] = useState<Session>(() =>
    persistence ? { kind: 'loading' } : { kind: 'editing', store: createEditorStore(newProject()) },
  );
  const [reloading, setReloading] = useState(false);
  const sessionRef = useRef(session);
  /** The project last saved or read from storage, so that reading one back isn't saving it. */
  const savedRef = useRef<Project | null>(null);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  // Open: read the saved project once this tab knows whether it may edit, and only then make
  // the store, so nothing is saved over a project that hasn't been read.
  useEffect(() => {
    if (!persistence) return;
    let live = true;
    void (async () => {
      await whenSettled(persistence.lock);
      const result = await persistence.storage.load();
      if (live) setSession(sessionFor(result));
    })();
    return () => {
      live = false;
    };
  }, [persistence]);

  // A read-only tab that gets the lock reads the project again: the other tab has changed it.
  useEffect(() => {
    if (!persistence) return;
    let live = true;
    let wasReadOnly = persistence.lock.getState().mode === 'read-only';
    const reload = async () => {
      setReloading(true);
      try {
        const result = await persistence.storage.load();
        if (!live) return;
        const current = sessionRef.current;
        if (result.status === 'ok' && current.kind === 'editing') {
          savedRef.current = result.project;
          current.store.replaceProject(result.project);
        } else if (result.status === 'ok' || result.status === 'unreadable') {
          setSession(sessionFor(result));
        } else if (result.status === 'empty' && current.kind !== 'editing') {
          setSession(sessionFor(result));
        }
      } finally {
        if (live) setReloading(false);
      }
    };
    const stop = persistence.lock.subscribe((tab) => {
      if (tab.mode === 'read-only') wasReadOnly = true;
      if (tab.mode !== 'editing' || !wasReadOnly) return;
      wasReadOnly = false;
      void reload();
    });
    return () => {
      live = false;
      stop();
    };
  }, [persistence]);

  // Every change to the project is saved soon after, and the last one as the page goes away.
  // A layout effect, so the editor listens in the same task that puts it on the page: with a
  // passive effect, a change made before React got round to it was taken as already saved.
  const store = session.kind === 'editing' ? session.store : null;
  useLayoutEffect(() => {
    if (!persistence || !store) return;
    const { storage } = persistence;
    savedRef.current = store.getState().project;
    const stop = store.subscribe((state) => {
      if (state.project === savedRef.current) return;
      savedRef.current = state.project;
      storage.save(state.project);
    });
    const flush = () => {
      void storage.flush();
    };
    window.addEventListener('pagehide', flush);
    return () => {
      stop();
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [persistence, store]);

  const tab = useTabState(persistence);
  const startNew = useCallback(async () => {
    if (!persistence) return;
    const project = await startNewProject(persistence);
    setSession({ kind: 'editing', store: createEditorStore(project) });
  }, [persistence]);

  if (session.kind === 'loading') {
    return (
      <main>
        <p role="status">Opening your project…</p>
      </main>
    );
  }
  if (session.kind === 'unreadable') {
    return (
      <UnreadableProject
        message={session.result.message}
        text={session.result.text}
        fileName={session.result.fileName}
        canReplace={tab.mode === 'editing' && !reloading}
        onStartNew={() => void startNew()}
      />
    );
  }
  return <EditorShell store={session.store} persistence={persistence} reloading={reloading} />;
}
