import { useId, useState, type ChangeEvent, type FormEvent } from 'react';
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
export function UploadDialog({ onClose }: { onClose: () => void }) {
  const store = useEditorStore();
  const componentsDir = useEditorState((s) => s.project.settings.componentsDir);
  const id = useId();
  const [targetDir, setTargetDir] = useState(componentsDir);
  const [pastePath, setPastePath] = useState(() => defaultPastePath(componentsDir));
  const [pasteText, setPasteText] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const chosen = Array.from(input.files ?? []);
    input.value = '';
    if (chosen.length === 0) return;
    const target = parseTargetDir(targetDir);
    if (!target.ok) return setOutcome({ added: [], skipped: [], errors: [target.error] });

    setBusy(true);
    try {
      const prepared = await prepareUpload(chosen.map(fromBrowserFile), target.dir);
      if (prepared.refused.length > 0) {
        return setOutcome({ added: [], skipped: prepared.skipped, errors: prepared.refused });
      }
      const result = store.putFiles(prepared.files);
      setOutcome({
        added: result.ok ? prepared.files.map((file) => file.path) : [],
        skipped: prepared.skipped,
        errors: result.ok ? [] : result.error.split('\n'),
      });
    } catch {
      setOutcome({
        added: [],
        skipped: [],
        errors: ["A file couldn't be read, so nothing was added."],
      });
    } finally {
      setBusy(false);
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
    <div role="dialog" aria-label="Add files to the project" className="upload-dialog">
      <label htmlFor={`${id}-target`}>Target folder</label>
      <input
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
          disabled={busy}
          onChange={(event) => void upload(event)}
        />
      </label>
      <label>
        Upload files
        <input type="file" multiple disabled={busy} onChange={(event) => void upload(event)} />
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
      {outcome !== null && outcome.errors.length === 0 ? (
        <p role="status">
          Added {outcome.added.length} {outcome.added.length === 1 ? 'file' : 'files'}.
        </p>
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

      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
