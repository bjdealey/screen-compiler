import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { Button } from '../ui/button.tsx';
import { Input } from '../ui/fields.tsx';
import { useEditorState } from './EditorContext.tsx';
import { CossNotice } from './CossNotice.tsx';
import { ComponentList } from './ComponentList.tsx';
import { UploadDialog } from './UploadDialog.tsx';
import { FileList } from './FileList.tsx';

/** The library panel: every uploaded file and every component in them, filtered by one search. */
export function Library() {
  const files = useEditorState((s) => s.project.files);
  const analysis = useEditorState((s) => s.analysis);
  const [query, setQuery] = useState('');
  const [uploading, setUploading] = useState(false);
  const uploadButton = useRef<HTMLButtonElement>(null);
  const dialogId = useId();

  const focusUpload = useCallback(() => uploadButton.current?.focus(), []);

  const needle = query.trim().toLowerCase();
  const shownFiles = useMemo(
    () => files.filter((f) => needle === '' || f.path.toLowerCase().includes(needle)),
    [files, needle],
  );
  const shownComponents = useMemo(
    () =>
      (analysis?.components ?? []).filter(
        (c) =>
          needle === '' ||
          c.name.toLowerCase().includes(needle) ||
          c.ref.file.toLowerCase().includes(needle),
      ),
    [analysis, needle],
  );

  return (
    <div className="library">
      <div className="library-head">
        <Input
          type="search"
          aria-label="Search the library"
          placeholder="Search files and components"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button
          ref={uploadButton}
          variant="outline"
          size="sm"
          aria-expanded={uploading}
          aria-controls={uploading ? dialogId : undefined}
          onClick={() => setUploading((open) => !open)}
        >
          Upload
        </Button>
      </div>
      {uploading ? (
        <UploadDialog
          id={dialogId}
          onClose={() => {
            setUploading(false);
            uploadButton.current?.focus();
          }}
        />
      ) : null}
      <CossNotice onGone={focusUpload} />
      <h2>Files</h2>
      <FileList files={shownFiles} filtered={needle !== ''} />
      <h2>Components</h2>
      <ComponentList components={shownComponents} filtered={needle !== ''} />
    </div>
  );
}
