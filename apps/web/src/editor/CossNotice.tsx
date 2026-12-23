import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { missingAliasImports, missingCossFiles } from '../coss/missing.ts';
import { loadCossRegistry, type CossKey, type RegistryResult } from '../coss/registry.ts';
import { Alert } from '../ui/alert.tsx';
import { Button } from '../ui/button.tsx';
import { copyText } from './copyText.ts';
import { useEditorState, useEditorStore } from './EditorContext.tsx';

interface Added {
  paths: string[];
  /** The coss files to add to the owner's app: what the project asked for, not what those import. */
  asked: CossKey[];
}

const NAMES = new Intl.ListFormat('en', { type: 'conjunction' });

/** "ui/accordion.tsx" is "accordion", which is also its name in coss's registry. */
const nameOf = (key: CossKey): string => key.replace(/^.*\/|\.tsx?$/g, '');

const count = (files: number, noun: string): string => `${files} ${noun}${files === 1 ? '' : 's'}`;

/**
 * Offers the coss ui files that the project's components import and the project doesn't have
 * (spec/SPEC-coss-preview.md), and says how to add the same files to the owner's app. Shows nothing
 * for a project that needs none.
 */
export function CossNotice({ load = loadCossRegistry }: { load?: () => Promise<RegistryResult> }) {
  const store = useEditorStore();
  const files = useEditorState((s) => s.project.files);
  const aliases = useEditorState((s) => s.project.settings.aliases);
  const modules = useEditorState((s) => s.analysis?.modules);
  const [copy, setCopy] = useState<RegistryResult | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [lastAdded, setLastAdded] = useState<Added | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const id = useId();

  const needed = useMemo(
    () => modules !== undefined && missingAliasImports(modules, aliases).length > 0,
    [modules, aliases],
  );
  const offer = useMemo(
    () =>
      copy?.ok === true && modules !== undefined
        ? missingCossFiles({ files, aliases }, modules, copy.registry)
        : null,
    [copy, files, aliases, modules],
  );

  // `load` keeps the copy once it has it, so asking again after an edit costs nothing.
  const loaded = copy?.ok === true;
  useEffect(() => {
    if (!needed || loaded) return;
    let current = true;
    void load().then((result) => {
      if (current) setCopy(result);
    });
    return () => {
      current = false;
    };
  }, [needed, loaded, load]);

  // The button that was pressed is gone, so what happened takes focus and is read out.
  useEffect(() => {
    if (lastAdded !== null) noticeRef.current?.focus();
  }, [lastAdded]);

  // Undoing the change takes its result away too.
  const present = useMemo(() => new Set(files.map((file) => file.path)), [files]);
  const added = lastAdded?.paths.every((path) => present.has(path)) === true ? lastAdded : null;

  const missing = offer !== null && offer.files.length > 0 ? offer : null;
  const failure = needed && copy?.ok === false ? copy.reason : null;

  const add = () => {
    if (missing === null) return;
    const result = store.putFiles(missing.files);
    if (!result.ok) return setErrors(result.error.split('\n'));
    setErrors([]);
    setLastAdded({
      paths: missing.files.map((file) => file.path),
      asked: [...new Set([...(added?.asked ?? []), ...missing.asked])],
    });
  };

  if (missing === null && failure === null && added === null) return null;
  return (
    <div
      ref={noticeRef}
      role="group"
      tabIndex={-1}
      aria-label="coss ui files"
      className="coss-notice"
    >
      {added !== null ? <AddedFiles added={added} onDismiss={() => setLastAdded(null)} /> : null}
      {missing !== null ? (
        <Alert role="status" variant="info" aria-labelledby={`${id}-title`}>
          <h2 id={`${id}-title`}>Some components need coss ui files</h2>
          <p>
            {NAMES.format(missing.asked.map(nameOf))}{' '}
            {missing.asked.length === 1 ? 'isn’t' : 'aren’t'} in the project. Your app needs these
            files too.
          </p>
          <Button size="sm" onClick={add}>
            Add {count(missing.files.length, 'coss file')}
          </Button>
        </Alert>
      ) : null}
      {missing !== null && errors.length > 0 ? (
        <Alert variant="error">
          <p>Nothing was added.</p>
          <ul>
            {errors.map((error, i) => (
              <li key={i}>{error}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {failure === 'failed' ? (
        <Alert role="status" variant="warning">
          <p>Some imports aren’t in the project. The editor couldn’t check if coss ui has them.</p>
          <Button variant="outline" size="sm" onClick={() => void load().then(setCopy)}>
            Try again
          </Button>
        </Alert>
      ) : null}
      {failure === 'outdated' ? (
        <Alert role="status" variant="warning">
          <p>
            Some imports aren’t in the project. Reload the page to check if coss ui has them: the
            editor has a newer version.
          </p>
        </Alert>
      ) : null}
    </div>
  );
}

function AddedFiles({ added, onDismiss }: { added: Added; onDismiss: () => void }) {
  return (
    <Alert role="status" variant="success">
      <p>Added {count(added.paths.length, 'coss file')}:</p>
      <ul>
        {added.paths.map((path) => (
          <li key={path}>{path}</li>
        ))}
      </ul>
      <p>Your app needs them too. Run this in it:</p>
      <Command
        text={`npx shadcn@latest add ${added.asked.map((k) => `@coss/${nameOf(k)}`).join(' ')}`}
      />
      <Button variant="outline" size="sm" onClick={onDismiss}>
        Dismiss
      </Button>
    </Alert>
  );
}

function Command({ text }: { text: string }) {
  const [message, setMessage] = useState('');
  const copy = async () => {
    const copied = await copyText(text, 'The coss command could not be copied.');
    setMessage(copied ? 'Copied.' : 'Couldn’t copy. Select the command and copy it yourself.');
  };
  return (
    <div className="coss-command">
      <code>{text}</code>
      <Button variant="outline" size="xs" aria-label={`Copy ${text}`} onClick={() => void copy()}>
        Copy
      </Button>
      <span role="status">{message}</span>
    </div>
  );
}
