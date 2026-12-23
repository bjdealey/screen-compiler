import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  defaultPastePath,
  fromBrowserFile,
  parseTargetDir,
  pastedFile,
  prepareUpload,
  SKIP_MESSAGES,
  type SkippedFile,
} from '../project/uploads.ts';
import { reportError } from '../sentry.ts';
import { Alert } from '../ui/alert.tsx';
import { Button } from '../ui/button.tsx';
import { Input, Textarea } from '../ui/fields.tsx';
import { useEditorState, useEditorStore } from './EditorContext.tsx';

interface Outcome {
  added: string[];
  /** The file a paste replaced; it is in `added` too. */
  replaced?: string;
  skipped: SkippedFile[];
  /** One line each; when there are any, nothing was added. */
  errors: string[];
}

function summaryOf({ added, replaced }: Outcome): string {
  if (replaced !== undefined) return `Replaced ${replaced}.`;
  return `Added ${added.length} ${added.length === 1 ? 'file' : 'files'}.`;
}

/** Brings a folder, picked files or pasted source into the project, all together or not at all. */
export function UploadDialog({ id: dialogId, onClose }: { id?: string; onClose: () => void }) {
  const store = useEditorStore();
  const componentsDir = useEditorState((s) => s.project.settings.componentsDir);
  const id = useId();
  const [targetDir, setTargetDir] = useState(componentsDir);
  const [pastePath, setPastePath] = useState(() =>
    defaultPastePath(componentsDir, store.getState().project.files),
  );
  const replaces = useEditorState((s) =>
    s.project.files.some((file) => file.path === pastePath.trim()),
  );
  const [pasteText, setPasteText] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // A ref, not state: the file inputs stay enabled (disabling the focused one drops focus to
  // <body>), so a second pick while one upload runs is ignored here instead.
  const busy = useRef(false);
  const targetRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  // Keyboard users land inside the dialog when it opens.
  useEffect(() => {
    targetRef.current?.focus();
  }, []);

  // Each new result takes focus, so keyboard and screen-reader users land on what happened and
  // Escape still closes the dialog from there.
  useEffect(() => {
    if (outcome !== null) resultRef.current?.focus();
  }, [outcome]);

  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    }
  };

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const chosen = Array.from(input.files ?? []);
    input.value = '';
    if (chosen.length === 0 || busy.current) return;
    const target = parseTargetDir(targetDir);
    if (!target.ok) return setOutcome({ added: [], skipped: [], errors: [target.error] });

    busy.current = true;
    try {
      const prepared = await prepareUpload(
        chosen.map(fromBrowserFile),
        target.dir,
        undefined,
        store.getState().project,
      );
      if (prepared.refused.length > 0) {
        return setOutcome({ added: [], skipped: prepared.skipped, errors: prepared.refused });
      }
      const result = store.putFiles(prepared.files);
      setOutcome({
        added: result.ok ? prepared.files.map((file) => file.path) : [],
        skipped: prepared.skipped,
        errors: result.ok ? [] : result.error.split('\n'),
      });
    } catch (error) {
      // prepareUpload names the files it can't read; anything else is not a read failure.
      reportError('An upload failed unexpectedly.', error);
      const detail = error instanceof Error ? ` (${error.message})` : '';
      setOutcome({
        added: [],
        skipped: [],
        errors: [`The upload failed unexpectedly, so nothing was added${detail}.`],
      });
    } finally {
      busy.current = false;
    }
  };

  const addPasted = (event: FormEvent) => {
    event.preventDefault();
    const pasted = pastedFile(pastePath, pasteText);
    if (!pasted.ok) return setOutcome({ added: [], skipped: [], errors: [pasted.error] });
    const { path } = pasted.file;
    const result = store.putFiles([pasted.file]);
    if (!result.ok) {
      return setOutcome({ added: [], skipped: [], errors: result.error.split('\n') });
    }
    setOutcome({ added: [path], ...(replaces ? { replaced: path } : {}), skipped: [], errors: [] });
    // Ready for the next one. With the source gone, a double click can't add it twice.
    setPasteText('');
    setPastePath(defaultPastePath(componentsDir, store.getState().project.files));
  };

  return (
    <div
      id={dialogId}
      role="dialog"
      aria-labelledby={`${id}-title`}
      className="upload-dialog"
      onKeyDown={closeOnEscape}
    >
      <h3 id={`${id}-title`}>Add files to the project</h3>
      <div className="upload-field">
        <label htmlFor={`${id}-target`}>Target folder</label>
        <Input
          ref={targetRef}
          id={`${id}-target`}
          value={targetDir}
          spellCheck={false}
          onChange={(event) => setTargetDir(event.target.value)}
        />
      </div>

      <label className="upload-field">
        Upload a folder
        <Input
          type="file"
          // webkitdirectory isn't in React's types; the browser reads it as a plain attribute.
          {...{ webkitdirectory: '' }}
          onChange={(event) => void upload(event)}
        />
      </label>
      <label className="upload-field">
        Upload files
        <Input type="file" multiple onChange={(event) => void upload(event)} />
      </label>

      <form className="upload-field" onSubmit={addPasted}>
        <label htmlFor={`${id}-path`}>Path for pasted source</label>
        <Input
          id={`${id}-path`}
          value={pastePath}
          spellCheck={false}
          onChange={(event) => setPastePath(event.target.value)}
        />
        <label htmlFor={`${id}-source`}>Pasted source</label>
        <Textarea
          className="font-mono"
          id={`${id}-source`}
          rows={8}
          spellCheck={false}
          value={pasteText}
          onChange={(event) => setPasteText(event.target.value)}
        />
        <Button type="submit" size="sm" disabled={pasteText.trim() === ''}>
          {replaces ? 'Replace file' : 'Add pasted file'}
        </Button>
      </form>

      <div
        ref={resultRef}
        role="group"
        tabIndex={-1}
        aria-label="Upload result"
        className="upload-result"
      >
        {/* Always mounted, so a change of text is announced. */}
        <p role="status">
          {outcome !== null && outcome.errors.length === 0 ? summaryOf(outcome) : ''}
        </p>
        {outcome !== null && outcome.errors.length > 0 ? (
          <Alert variant="error">
            <p>Nothing was added.</p>
            <ul>
              {outcome.errors.map((error, i) => (
                <li key={i}>{error}</li>
              ))}
            </ul>
          </Alert>
        ) : null}
        {outcome !== null && outcome.skipped.length > 0 ? (
          <div>
            <p>Skipped {outcome.skipped.length}:</p>
            <ul aria-label="Skipped files">
              {outcome.skipped.map((file, i) => (
                <li key={i}>
                  {file.name}: {SKIP_MESSAGES[file.reason]}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      <Button variant="outline" size="sm" onClick={onClose}>
        Close
      </Button>
    </div>
  );
}
