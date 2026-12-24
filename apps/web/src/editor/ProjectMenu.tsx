import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import type { Persistence } from '../project/persistence.ts';
import {
  newProject,
  openProjectFile,
  projectDownload,
  saveTextFile,
  startNewProject,
} from '../project/projectFileActions.ts';
import { reportError } from '../sentry.ts';
import { useEditorStore, useReadOnly } from './EditorContext.tsx';
import { Alert } from '../ui/alert.tsx';
import { Button } from '../ui/button.tsx';

const NEVER_DOWNLOADED = 'Not downloaded yet.';
const DATA_WARNING =
  'Clearing this site’s data in the browser deletes a project that hasn’t been downloaded.';

export interface ProjectMenuProps {
  /** Where the project and when it was last downloaded are kept. Without it nothing is stored. */
  persistence?: Persistence;
  /** Hands a file to the browser to save. Tests inject one. */
  saveFile?: (fileName: string, text: string) => void;
  /** The time to record for a download. */
  now?: () => Date;
}

type Confirming = 'open' | 'new' | null;
type Notice = { kind: 'done' | 'error'; messages: string[] } | null;

/**
 * When the project was last downloaded, read from the saved record, and a way to record a new
 * time. The record is read again whenever this tab's right to edit changes (`readOnly`) and
 * whenever its lock changes: the editing tab may have downloaded, or started a new project,
 * since this one last read it. A read replaces the value outright, but never one that began
 * before, or while, this tab recorded a time of its own.
 */
function useLastDownloaded(persistence: Persistence | undefined, readOnly: boolean) {
  const [at, setAt] = useState<string | null>(null);
  /** Bumped when a change made here is done, so that a read that began before it can't undo it. */
  const changes = useRef(0);
  const writing = useRef(0);
  useEffect(() => {
    if (!persistence) return;
    let live = true;
    const read = () => {
      const seen = changes.current;
      void persistence.meta.readLastDownloadedAt().then((saved) => {
        if (live && changes.current === seen && writing.current === 0) setAt(saved);
      });
    };
    read();
    const stop = persistence.lock.subscribe(read);
    return () => {
      live = false;
      stop();
    };
  }, [persistence, readOnly]);
  const record = useCallback(
    async (next: string | null) => {
      writing.current += 1;
      setAt(next);
      try {
        await persistence?.meta.writeLastDownloadedAt(next);
      } finally {
        writing.current -= 1;
        changes.current += 1;
      }
    },
    [persistence],
  );
  /** Shows that there is no download time, for a change made elsewhere that has already saved it. */
  const forget = useCallback(() => {
    changes.current += 1;
    setAt(null);
  }, []);
  return [at, record, forget] as const;
}

/**
 * The project menu: download the project as a file, open one (replacing the project), or start a
 * new one (clearing the browser's copy). Opening and starting new ask first. It is disabled in a
 * tab that may not edit.
 */
export function ProjectMenu({
  persistence,
  saveFile = saveTextFile,
  now = () => new Date(),
}: ProjectMenuProps) {
  const store = useEditorStore();
  const readOnly = useReadOnly();
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const menuId = useId();
  const noticeId = useId();
  const warningId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [lastDownloadedAt, recordLastDownloaded, forgetLastDownloaded] = useLastDownloaded(
    persistence,
    readOnly,
  );

  /** Closes the menu and puts focus back on the button that opened it. */
  const close = useCallback(() => {
    setOpen(false);
    setConfirming(null);
    trigger.current?.focus();
  }, []);

  // A tab that stops being the editing one closes the menu at once.
  useEffect(() => {
    if (readOnly) {
      setOpen(false);
      setConfirming(null);
      // What was said about the project this tab had is no longer about the one it will have.
      setNotice(null);
    }
  }, [readOnly]);

  // A confirmation that appears takes focus, on its safe choice, so it is announced with its
  // warning and Enter can't confirm by accident.
  useEffect(() => {
    if (confirming) cancelButton.current?.focus();
  }, [confirming]);

  const cancelConfirm = () => {
    const invoker = confirming === 'new' ? newButton : openButton;
    setConfirming(null);
    invoker.current?.focus();
  };

  const download = async () => {
    if (readOnlyRef.current) return;
    close();
    const { fileName, text } = projectDownload(store.getState().project);
    try {
      saveFile(fileName, text);
    } catch (error) {
      reportError('The project could not be downloaded.', error);
      setNotice({ kind: 'error', messages: ['The project could not be downloaded.'] });
      return;
    }
    const at = now().toISOString();
    setNotice({ kind: 'done', messages: [`Downloaded ${fileName}.`] });
    await recordLastDownloaded(at);
  };

  const chooseFile = () => {
    setConfirming(null);
    // The confirmation is going away; focus stays in the menu, where it is again after the picker.
    openButton.current?.focus();
    fileInput.current?.click();
  };

  const opened = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file || readOnlyRef.current) return;
    setBusy(true);
    try {
      const result = await openProjectFile(file);
      // The tab may have lost the editing lock while the file was read.
      if (readOnlyRef.current) return;
      if (!result.ok) {
        setNotice({
          kind: 'error',
          messages: [`Couldn’t open ${file.name}:`, ...result.messages],
        });
        return;
      }
      // The download time belongs to the project that was here, not the one that is opened.
      await recordLastDownloaded(null);
      if (readOnlyRef.current) return;
      store.setAnalysis(null);
      store.replaceProject(result.project);
      close();
      setNotice({ kind: 'done', messages: [`Opened ${file.name}.`] });
    } finally {
      setBusy(false);
    }
  };

  const startNew = async () => {
    if (readOnlyRef.current) return;
    setBusy(true);
    try {
      const project = persistence ? await startNewProject(persistence) : newProject();
      // The tab may have lost the editing lock while the copy was cleared.
      if (readOnlyRef.current) return;
      forgetLastDownloaded();
      store.setAnalysis(null);
      store.replaceProject(project);
      close();
      setNotice({ kind: 'done', messages: ['Started a new project.'] });
    } finally {
      setBusy(false);
    }
  };

  const downloaded = lastDownloadedAt ? new Date(lastDownloadedAt) : null;
  const when = downloaded ? `Last downloaded ${downloaded.toLocaleString()}.` : NEVER_DOWNLOADED;

  return (
    <div
      className="project-menu"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) close();
      }}
    >
      <div className="project-menu-anchor">
        <Button
          ref={trigger}
          variant="outline"
          size="sm"
          aria-expanded={open && !readOnly}
          aria-controls={menuId}
          disabled={readOnly}
          onClick={() => {
            setOpen((current) => !current);
            setConfirming(null);
          }}
        >
          Project
        </Button>
        {open && !readOnly ? (
          <div id={menuId} className="project-menu-list" role="group" aria-label="Project">
            <Button
              className="justify-start"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void download()}
            >
              Download project
            </Button>
            <Button
              ref={openButton}
              className="justify-start"
              variant="ghost"
              size="sm"
              disabled={busy}
              aria-expanded={confirming === 'open'}
              onClick={() => setConfirming('open')}
            >
              Open project…
            </Button>
            <Button
              ref={newButton}
              className="justify-start"
              variant="ghost"
              size="sm"
              disabled={busy}
              aria-expanded={confirming === 'new'}
              onClick={() => setConfirming('new')}
            >
              New project
            </Button>
            {confirming === 'open' ? (
              <div
                role="alertdialog"
                aria-label="Open project"
                aria-describedby={warningId}
                className="project-menu-confirm"
              >
                <p id={warningId}>
                  Opening a project replaces the project in this editor, and undo can’t bring it
                  back. Download it first if you want to keep it.
                </p>
                <Button variant="destructive" size="sm" onClick={chooseFile}>
                  Choose a file to open
                </Button>
                <Button ref={cancelButton} variant="outline" size="sm" onClick={cancelConfirm}>
                  Cancel
                </Button>
              </div>
            ) : null}
            {confirming === 'new' ? (
              <div
                role="alertdialog"
                aria-label="New project"
                aria-describedby={warningId}
                className="project-menu-confirm"
              >
                <p id={warningId}>
                  A new project clears the copy saved in this browser, and undo can’t bring it back.
                  Download the project first if you want to keep it.
                </p>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={busy}
                  onClick={() => void startNew()}
                >
                  Start a new project
                </Button>
                <Button ref={cancelButton} variant="outline" size="sm" onClick={cancelConfirm}>
                  Cancel
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      <input
        ref={fileInput}
        type="file"
        accept=".json,application/json"
        aria-label="Project file"
        hidden
        tabIndex={-1}
        onChange={(event) => void opened(event)}
      />
      <small
        className="project-menu-status"
        data-status="last-downloaded"
        title={`${when} ${DATA_WARNING}`}
      >
        {downloaded ? (
          <>
            Last downloaded{' '}
            <time dateTime={lastDownloadedAt ?? undefined}>{downloaded.toLocaleString()}</time>.
          </>
        ) : (
          NEVER_DOWNLOADED
        )}{' '}
        {DATA_WARNING}
      </small>
      {notice ? (
        <Alert
          id={noticeId}
          variant={notice.kind === 'error' ? 'error' : 'default'}
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className="project-menu-notice"
        >
          {notice.messages.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </Alert>
      ) : null}
    </div>
  );
}
