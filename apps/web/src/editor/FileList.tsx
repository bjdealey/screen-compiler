import { useState } from 'react';
import type { AppPath, ProjectFile } from '@screen-compiler/shared';
import { useEditorStore } from './EditorContext.tsx';

/** The uploaded files by app path, each with rename, move and delete. */
export function FileList({ files }: { files: ProjectFile[] }) {
  if (files.length === 0) return <p className="library-empty">No files.</p>;
  return (
    <ul className="library-list" aria-label="Files">
      {files.map((file) => (
        <FileRow key={file.path} path={file.path} />
      ))}
    </ul>
  );
}

function FileRow({ path }: { path: AppPath }) {
  const store = useEditorStore();
  const [mode, setMode] = useState<'view' | 'rename' | 'delete'>('view');
  const [draft, setDraft] = useState(path);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setMode('view');
    setError(null);
  };

  const save = () => {
    const to = draft.trim();
    if (to === path) return close();
    const result = store.renameFile(path, to);
    if (result.ok) close();
    else setError(result.error);
  };

  if (mode === 'rename') {
    return (
      <li className="library-row">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <label>
            New path for {path}
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              spellCheck={false}
            />
          </label>
          <button type="submit">Save</button>
          <button type="button" onClick={close}>
            Cancel
          </button>
          {error ? <p role="alert">{error}</p> : null}
        </form>
      </li>
    );
  }

  if (mode === 'delete') {
    return (
      <li className="library-row">
        <div role="group" aria-label={`Confirm delete of ${path}`}>
          <p>Delete {path}? You can undo this.</p>
          <button
            type="button"
            onClick={() => {
              const result = store.removeFile(path);
              if (result.ok) close();
              else setError(result.error);
            }}
          >
            Delete
          </button>
          <button type="button" onClick={close}>
            Cancel
          </button>
          {error ? <p role="alert">{error}</p> : null}
        </div>
      </li>
    );
  }

  return (
    <li className="library-row">
      <span className="library-path">{path}</span>
      <button
        type="button"
        aria-label={`Rename or move ${path}`}
        onClick={() => {
          setDraft(path);
          setMode('rename');
        }}
      >
        Rename
      </button>
      <button type="button" aria-label={`Delete ${path}`} onClick={() => setMode('delete')}>
        Delete
      </button>
    </li>
  );
}
