import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { serializeProject } from '@screen-compiler/shared';
import {
  defaultPastePath,
  fromBrowserFile,
  parseTargetDir,
  pastedFile,
  prepareUpload,
  SKIP_MESSAGES,
  type SkippedFile,
} from '../project/uploads.ts';
import { useEditorState, useEditorStore } from './EditorContext.tsx';

interface Outcome {
  added: string[];
  skipped: SkippedFile[];
  /** One line each; when there are any, nothing was added. */
  errors: string[];
}

/** Brings a folder, picked files or pasted source into the project, all together or not at all. */
export function UploadDialog({ id: dialogId, onClose }: { id?: string; onClose: () => void }) {
  const store = useEditorStore();
  const componentsDir = useEditorState((s) => s.project.settings.componentsDir);
  const id = useId();
  const [targetDir, setTargetDir] = useState(componentsDir);
  const [pastePath, setPastePath] = useState(() => defaultPastePath(componentsDir));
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
        new TextEncoder().encode(serializeProject(store.getState().project)).length,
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
    const result = store.putFiles([pasted.file]);
    setOutcome({
      added: result.ok ? [pasted.file.path] : [],
      skipped: [],
      errors: result.ok ? [] : result.error.split('\n'),
    });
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
      <label htmlFor={`${id}-target`}>Target folder</label>
      <input
        ref={targetRef}
        id={`${id}-target`}
        value={targetDir}
        spellCheck={false}
        onChange={(event) => setTargetDir(event.target.value)}
      />

      <label>
        Upload a folder
        <input
          type="file"
          // webkitdirectory isn't in React's types; the browser reads it as a plain attribute.
          {...{ webkitdirectory: '' }}
          onChange={(event) => void upload(event)}
        />
      </label>
      <label>
        Upload files
        <input type="file" multiple onChange={(event) => void upload(event)} />
      </label>

      <form onSubmit={addPasted}>
        <label htmlFor={`${id}-path`}>Path for pasted source</label>
        <input
          id={`${id}-path`}
          value={pastePath}
          spellCheck={false}
          onChange={(event) => setPastePath(event.target.value)}
        />
        <label htmlFor={`${id}-source`}>Pasted source</label>
        <textarea
          id={`${id}-source`}
          rows={8}
          spellCheck={false}
          value={pasteText}
          onChange={(event) => setPasteText(event.target.value)}
        />
        <button type="submit">Add pasted file</button>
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
          {outcome !== null && outcome.errors.length === 0
            ? `Added ${outcome.added.length} ${outcome.added.length === 1 ? 'file' : 'files'}.`
            : ''}
        </p>
        {outcome !== null && outcome.errors.length > 0 ? (
          <div role="alert">
            <p>Nothing was added.</p>
            <ul>
              {outcome.errors.map((error, i) => (
                <li key={i}>{error}</li>
              ))}
            </ul>
          </div>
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

      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
