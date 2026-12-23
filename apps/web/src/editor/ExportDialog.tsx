import { useEffect, useId, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import type { Diagnostic, ExportResponse } from '@screen-compiler/shared';
import { exportScreen, type ExportResult } from '../api/client.ts';
import { saveTextFile } from '../project/projectFileActions.ts';
import { reportError } from '../sentry.ts';
import { Alert } from '../ui/alert.tsx';
import { Button } from '../ui/button.tsx';
import { useEditorState, useEditorStore, useReadOnly } from './EditorContext.tsx';

const OUTDATED_MESSAGE = 'This editor is out of date. Reload the page to keep working.';

/** Opens the export dialog. There must be a screen to export, in a tab that may edit. */
export function ExportButton({ ref, onClick }: { ref: Ref<HTMLButtonElement>; onClick(): void }) {
  const hasScreen = useEditorState((s) => s.currentScreenId !== null);
  const readOnly = useReadOnly();
  return (
    <Button
      ref={ref}
      size="sm"
      aria-haspopup="dialog"
      disabled={readOnly || !hasScreen}
      onClick={onClick}
    >
      Export
    </Button>
  );
}

/**
 * Exports the screen that is on the canvas when the dialog opens, and offers the file to
 * download or copy. The editor behind it must be inert while it is open.
 */
export function ExportDialog({ onClose }: { onClose: () => void }) {
  const store = useEditorStore();
  const [{ project, screen }] = useState(() => {
    const state = store.getState();
    const current = state.project.screens.find((s) => s.id === state.currentScreenId);
    return { project: state.project, screen: current };
  });
  const [result, setResult] = useState<ExportResult | null>(null);
  /** How the last Download or Copy went. */
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // Kept in a ref so StrictMode's second run of the effect doesn't send a second request.
  const request = useRef<Promise<ExportResult> | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    dialog.current?.focus();
  }, []);

  useEffect(() => {
    if (!screen) return;
    let live = true;
    request.current ??= exportScreen({ files: project.files, settings: project.settings, screen });
    void request.current.then((reply) => {
      if (live) setResult(reply);
    });
    return () => {
      live = false;
    };
  }, [project, screen]);

  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') onClose();
  };

  const problem = problemText(result, outcome);

  return (
    <div className="export-backdrop">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="export-dialog"
        onKeyDown={closeOnEscape}
      >
        <h2 id={titleId}>Export {screen?.name}</h2>
        {result?.status === 'ok' ? (
          <ExportedFile file={result.response} onOutcome={setOutcome} />
        ) : null}
        {/* Always mounted, so a change of text is announced. */}
        <p role="status">{statusText(result, outcome)}</p>
        {problem !== null ? <Alert variant="error">{problem}</Alert> : null}
        <Button variant="outline" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}

type Outcome = { failed: boolean; message: string };

function statusText(result: ExportResult | null, outcome: Outcome | null): string {
  if (result === null) return 'Exporting…';
  if (result.status !== 'ok') return '';
  if (outcome === null) return 'Export ready.';
  return outcome.failed ? '' : outcome.message;
}

function problemText(result: ExportResult | null, outcome: Outcome | null): string | null {
  if (result?.status === 'error') return result.message;
  if (result?.status === 'outdated') return OUTDATED_MESSAGE;
  return outcome?.failed ? outcome.message : null;
}

/** The exported file: its path, what the type check found, the code, and how to take it away. */
function ExportedFile({
  file,
  onOutcome,
}: {
  file: ExportResponse;
  onOutcome: (outcome: Outcome) => void;
}) {
  const fileName = `${file.componentName}.tsx`;
  const succeeded = (message: string) => onOutcome({ failed: false, message });
  const failed = (message: string) => onOutcome({ failed: true, message });

  const download = () => {
    try {
      saveTextFile(fileName, file.code, 'text/plain;charset=utf-8');
    } catch (error) {
      reportError('The exported file could not be downloaded.', error);
      return failed('The file could not be downloaded.');
    }
    succeeded(`Downloaded ${fileName}.`);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(file.code);
    } catch (error) {
      // A browser that doesn't allow the clipboard isn't a fault in the editor.
      if (!(error instanceof DOMException && error.name === 'NotAllowedError')) {
        reportError('The exported code could not be copied.', error);
      }
      return failed('Couldn’t copy. Select the code and copy it yourself.');
    }
    succeeded('Copied to the clipboard.');
  };

  return (
    <>
      <p>
        <code>{file.path}</code>
      </p>
      <Diagnostics diagnostics={file.diagnostics} />
      <pre role="region" aria-label="Exported code" tabIndex={0} className="export-code">
        <code>{file.code}</code>
      </pre>
      <div className="export-actions">
        <Button size="sm" onClick={download}>
          Download
        </Button>
        <Button variant="outline" size="sm" onClick={() => void copy()}>
          Copy
        </Button>
      </div>
    </>
  );
}

const counted = (count: number, noun: string) =>
  count === 0 ? [] : [`${count} ${noun}${count === 1 ? '' : 's'}`];

const SEVERITY_LABELS = { error: 'Error', warning: 'Warning' } as const;

function Diagnostics({ diagnostics }: { diagnostics: Diagnostic[] }) {
  if (diagnostics.length === 0) return null;
  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  const heading = [
    ...counted(errors, 'error'),
    ...counted(diagnostics.length - errors, 'warning'),
  ].join(', ');
  return (
    <>
      <h3>{heading}</h3>
      <ul className="export-diagnostics">
        {diagnostics.map((d, i) => (
          <li key={i} data-severity={d.severity}>
            <strong>{SEVERITY_LABELS[d.severity]}</strong>, line {d.line}, column {d.column}:{' '}
            {d.message}
          </li>
        ))}
      </ul>
    </>
  );
}
