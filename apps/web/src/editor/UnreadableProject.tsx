import { useEffect, useState } from 'react';
import { productName } from '@screen-compiler/shared';
import { Alert } from '../ui/alert.tsx';
import { Button } from '../ui/button.tsx';

export interface UnreadableProjectProps {
  /** Why the saved project can't be read. */
  message: string;
  /** The saved record as it is, offered as a download. */
  text: string;
  fileName: string;
  /** False while another tab is editing: this tab can't replace the saved copy. */
  canReplace: boolean;
  /** The owner has confirmed they want a new project in its place. */
  onStartNew: () => void;
}

/** A download link for the text; a Blob where the browser has one, a data URL otherwise. */
function useDownloadUrl(text: string): string {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (typeof URL.createObjectURL === 'function') {
      const blobUrl = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      setUrl(blobUrl);
      return () => URL.revokeObjectURL(blobUrl);
    }
    setUrl(`data:application/json;charset=utf-8,${encodeURIComponent(text)}`);
    return undefined;
  }, [text]);
  return url;
}

/**
 * Shown instead of the editor when the saved project can't be read. The saved copy stays as it
 * is: the owner can download it, and a new project replaces it only after they confirm.
 */
export function UnreadableProject({
  message,
  text,
  fileName,
  canReplace,
  onStartNew,
}: UnreadableProjectProps) {
  const href = useDownloadUrl(text);
  useEffect(() => {
    document.title = productName;
  }, []);
  return (
    <main className="unreadable">
      <h1>{productName}</h1>
      <h2>The saved project can’t be opened</h2>
      <Alert variant="error">{message}</Alert>
      <p>
        The saved copy has not been changed. Download it to keep it, or to send it to someone who
        can repair it.
      </p>
      <p>
        <a href={href} download={fileName}>
          Download the saved copy ({fileName})
        </a>
      </p>
      <p>
        Starting a new project replaces the saved copy. Download it first if you want to keep it.
      </p>
      {canReplace ? null : (
        <p role="status">
          This project is open for editing in another tab. Close that tab to start a new project
          here.
        </p>
      )}
      <Button variant="destructive" size="sm" disabled={!canReplace} onClick={onStartNew}>
        Replace the saved copy with a new project
      </Button>
    </main>
  );
}
