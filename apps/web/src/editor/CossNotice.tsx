import type { ProjectFile } from '@screen-compiler/shared';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { missingAliasImports, missingCossFiles } from '../coss/missing.ts';
import { loadCossRegistry, type CossKey, type RegistryResult } from '../coss/registry.ts';
import { hasCossFile, mightNeedTheme, themePath } from '../coss/theme.ts';
import { Alert } from '../ui/alert.tsx';
import { Button } from '../ui/button.tsx';
import { copyText } from './copyText.ts';
import { useEditorState, useEditorStore } from './EditorContext.tsx';
import { CheckboxField } from './fields.tsx';

interface Added {
  paths: string[];
  /** The coss files to add to the owner's app: what the project asked for, not what those import. */
  asked: CossKey[];
  theme: boolean;
}

const THEME_HINT = 'If your app has its own Tailwind stylesheet, upload that instead.';
const TAILWIND_OFF =
  'coss ui needs Tailwind, which is off for this project. Set Tailwind to Auto in Settings.';

const NAMES = new Intl.ListFormat('en', { type: 'conjunction' });

/** "ui/accordion.tsx" is "accordion", which is also its name in coss's registry. */
const nameOf = (key: CossKey): string => key.replace(/^.*\/|\.tsx?$/g, '');

const count = (files: number, noun: string): string => `${files} ${noun}${files === 1 ? '' : 's'}`;

/**
 * Offers the coss ui files that the project's components import and the project doesn't have
 * (spec/SPEC-coss-preview.md), and coss's theme when it has no Tailwind stylesheet, and says how to
 * add the same to the owner's app. Shows nothing for a project that needs none. `onGone` is called
 * when a press of its own button makes it disappear, so focus can go somewhere.
 */
export function CossNotice({
  load = loadCossRegistry,
  onGone,
}: {
  load?: () => Promise<RegistryResult>;
  onGone?: () => void;
}) {
  const store = useEditorStore();
  const files = useEditorState((s) => s.project.files);
  const aliases = useEditorState((s) => s.project.settings.aliases);
  const modules = useEditorState((s) => s.analysis?.modules);
  const tailwindOff = useEditorState((s) => s.project.settings.tailwind === 'off');
  const [copy, setCopy] = useState<RegistryResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [withTheme, setWithTheme] = useState(true);
  // Why the last press was refused, and what it would have changed: it says nothing about another.
  const [refusal, setRefusal] = useState<{
    errors: string[];
    files: ProjectFile[];
    withTheme: boolean;
  } | null>(null);
  const [lastAdded, setLastAdded] = useState<Added | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const retried = useRef(false);
  const id = useId();

  const needed = useMemo(
    () =>
      modules !== undefined &&
      (missingAliasImports(modules, aliases).length > 0 || mightNeedTheme({ files, aliases })),
    [modules, aliases, files],
  );
  const offer = useMemo(
    () =>
      copy?.ok === true && modules !== undefined
        ? {
            missing: missingCossFiles({ files, aliases }, modules, copy.registry),
            hasCossFile: hasCossFile({ files, aliases }, copy.registry),
            themePath: themePath({ files, aliases }),
            theme: copy.registry.theme,
          }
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

  // The same after a press of "Try again" that worked.
  useEffect(() => {
    if (!retried.current) return;
    retried.current = false;
    if (copy?.ok === false && copy.reason === 'failed') return;
    if (noticeRef.current !== null) noticeRef.current.focus();
    else onGone?.();
  }, [copy, onGone]);

  const retry = async () => {
    if (checking) return;
    setChecking(true);
    const result = await load();
    retried.current = true;
    setChecking(false);
    setCopy(result);
  };

  // Undoing the change takes its result away too.
  const present = useMemo(() => new Set(files.map((file) => file.path)), [files]);
  const added = lastAdded?.paths.every((path) => present.has(path)) === true ? lastAdded : null;

  const missing = offer !== null && offer.missing.files.length > 0 ? offer.missing : null;
  // Offered with the files, or by itself to a project that already has some.
  const theme: ProjectFile | null =
    offer !== null && offer.themePath !== null && (missing !== null || offer.hasCossFile)
      ? { kind: 'css', path: offer.themePath, content: offer.theme }
      : null;
  const offered = [
    ...(missing?.files ?? []),
    ...(theme !== null && (missing === null || withTheme) ? [theme] : []),
  ];
  const failure = needed && copy?.ok === false ? copy.reason : null;

  const add = () => {
    const addsTheme = theme !== null && offered.includes(theme);
    const result = store.putFiles(offered, addsTheme ? { globalStyle: theme.path } : {});
    if (!result.ok) return setRefusal({ errors: result.error.split('\n'), files, withTheme });
    setRefusal(null);
    setLastAdded({
      paths: offered.map((file) => file.path),
      asked: [...new Set([...(added?.asked ?? []), ...(missing?.asked ?? [])])],
      theme: addsTheme || added?.theme === true,
    });
  };

  const dismiss = () => {
    setLastAdded(null);
    if (offered.length === 0 && failure === null) onGone?.();
    else noticeRef.current?.focus();
  };

  const errors = refusal?.files === files && refusal.withTheme === withTheme ? refusal.errors : [];

  if (offered.length === 0 && failure === null && added === null) return null;
  return (
    <div
      ref={noticeRef}
      role="group"
      tabIndex={-1}
      aria-label="coss ui files"
      className="coss-notice"
    >
      {added !== null ? <AddedFiles added={added} onDismiss={dismiss} /> : null}
      {missing !== null ? (
        <Alert role="status" variant="info" aria-labelledby={`${id}-title`}>
          <h2 id={`${id}-title`}>Some components need coss ui files</h2>
          <p>
            {NAMES.format(missing.asked.map(nameOf))}{' '}
            {missing.asked.length === 1 ? 'isn’t' : 'aren’t'} in the project. Your app needs these
            files too.
          </p>
          {theme !== null ? (
            <CheckboxField
              label={`Also add coss’s theme (${theme.path})`}
              hint={<p className="coss-hint">{THEME_HINT}</p>}
              checked={withTheme}
              onChange={setWithTheme}
            />
          ) : null}
          {tailwindOff ? <p>{TAILWIND_OFF}</p> : null}
          <Button size="sm" onClick={add}>
            Add {count(offered.length, 'coss file')}
          </Button>
        </Alert>
      ) : null}
      {missing === null && theme !== null ? (
        <Alert role="status" variant="info" aria-labelledby={`${id}-title`}>
          <h2 id={`${id}-title`}>The coss ui components have no theme</h2>
          <p>
            They look unstyled without one. This adds {theme.path}. {THEME_HINT}
          </p>
          {tailwindOff ? <p>{TAILWIND_OFF}</p> : null}
          <Button size="sm" onClick={add}>
            Add coss’s theme
          </Button>
        </Alert>
      ) : null}
      {offered.length > 0 && errors.length > 0 ? (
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
          <p>
            {checking
              ? 'Checking…'
              : 'The editor couldn’t check which coss ui files this project needs.'}
          </p>
          <Button variant="outline" size="sm" aria-disabled={checking} onClick={() => void retry()}>
            Try again
          </Button>
        </Alert>
      ) : null}
      {failure === 'outdated' ? (
        <Alert role="status" variant="warning">
          <p>
            The editor has a newer version. Reload the page to check which coss ui files this
            project needs.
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
      <p>Your app needs them too. In its folder, run:</p>
      {added.theme ? <Command text="npx shadcn@latest init @coss/style" /> : null}
      {added.asked.length > 0 ? (
        <Command
          text={`npx shadcn@latest add ${added.asked.map((key) => `@coss/${nameOf(key)}`).join(' ')}`}
        />
      ) : null}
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
