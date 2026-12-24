import { useState } from 'react';
import type { AppPath, ProjectFile } from '@screen-compiler/shared';
import { Alert } from '../ui/alert.tsx';
import { Button } from '../ui/button.tsx';
import { Empty, EmptyDescription, EmptyTitle } from '../ui/empty.tsx';
import { Input } from '../ui/fields.tsx';
import { useEditorStore } from './EditorContext.tsx';

/** The uploaded files by app path, each with rename, move and delete. */
export function FileList({
  files,
  filtered = false,
}: {
  files: ProjectFile[];
  /** A search is on, so an empty list needn't mean an empty project. */
  filtered?: boolean;
}) {
  if (files.length === 0) {
    return (
      <Empty>
        <EmptyTitle>No files.</EmptyTitle>
        <EmptyDescription>
          {filtered ? 'Try another search.' : 'Upload your components to start.'}
        </EmptyDescription>
      </Empty>
    );
  }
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
          className="library-form"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <label>
            New path for {path}
            <Input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              spellCheck={false}
            />
          </label>
          <Button type="submit" size="xs">
            Save
          </Button>
          <Button variant="outline" size="xs" onClick={close}>
            Cancel
          </Button>
          {error ? (
            <Alert variant="error" className="library-error">
              {error}
            </Alert>
          ) : null}
        </form>
      </li>
    );
  }

  if (mode === 'delete') {
    return (
      <li className="library-row">
        <div className="library-form" role="group" aria-label={`Confirm delete of ${path}`}>
          <p>Delete {path}? You can undo this.</p>
          <Button
            variant="destructive"
            size="xs"
            onClick={() => {
              const result = store.removeFile(path);
              if (result.ok) close();
              else setError(result.error);
            }}
          >
            Delete
          </Button>
          <Button variant="outline" size="xs" onClick={close}>
            Cancel
          </Button>
          {error ? (
            <Alert variant="error" className="library-error">
              {error}
            </Alert>
          ) : null}
        </div>
      </li>
    );
  }

  return (
    <li className="library-row library-file">
      <FilePath path={path} />
      <Button
        variant="ghost"
        size="xs"
        aria-label={`Rename or move ${path}`}
        onClick={() => {
          setDraft(path);
          setMode('rename');
        }}
      >
        Rename
      </Button>
      <Button
        variant="ghost"
        size="xs"
        aria-label={`Delete ${path}`}
        onClick={() => setMode('delete')}
      >
        Delete
      </Button>
    </li>
  );
}

/** A path on one line. When it doesn't fit, its folders are cut short before its file name is. */
export function FilePath({ path }: { path: AppPath }) {
  const nameAt = path.lastIndexOf('/') + 1;
  return (
    <span className="library-path" title={path}>
      <span className="library-folder">{path.slice(0, nameAt)}</span>
      <span className="library-name">{path.slice(nameAt)}</span>
    </span>
  );
}
