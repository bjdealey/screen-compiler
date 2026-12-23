import { useId, useState, type FocusEvent, type ReactNode } from 'react';
import {
  appPathSchema,
  globalStylesheets,
  pathAliasSchema,
  projectNameSchema,
  type AppPath,
  type PathAlias,
  type ProjectSettings,
} from '@screen-compiler/shared';
import { Button } from '../ui/button.tsx';
import { Input, NativeSelect, Radio } from '../ui/fields.tsx';
import { useEditorState, useEditorStore } from './EditorContext.tsx';

/** The first problem a schema finds in `value`, as a sentence fragment, or null. */
function problemOf(
  schema: {
    safeParse: (v: unknown) => { success: boolean; error?: { issues: { message: string }[] } };
  },
  value: unknown,
): string | null {
  const parsed = schema.safeParse(value);
  return parsed.success ? null : (parsed.error?.issues[0]?.message ?? 'is invalid');
}

function Field({
  label,
  hint,
  error,
  children,
  id,
}: {
  label: string;
  hint?: string;
  error: string | null;
  children: ReactNode;
  id: string;
}) {
  return (
    <div className="settings-field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint ? <small id={`${id}-hint`}>{hint}</small> : null}
      {error ? (
        <small id={`${id}-error`} role="alert" className="settings-error">
          {error}
        </small>
      ) : null}
    </div>
  );
}

/**
 * A text field that saves each valid edit at once. While the text is invalid it shows the
 * schema's message and leaves the project as it was; leaving the field puts the saved value back.
 */
function TextSetting({
  label,
  hint,
  value,
  validate,
  onSave,
}: {
  label: string;
  hint?: string;
  value: string;
  validate: (text: string) => string | null;
  onSave: (text: string) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? value;
  const error = draft === null ? null : validate(draft);
  return (
    <Field label={label} hint={hint} error={error} id={id}>
      <Input
        id={id}
        type="text"
        value={text}
        aria-invalid={error !== null || undefined}
        aria-describedby={
          [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') ||
          undefined
        }
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          if (validate(next) === null) onSave(next);
        }}
        onBlur={() => setDraft(null)}
      />
    </Field>
  );
}

const aliasProblem = (alias: PathAlias) => problemOf(pathAliasSchema, alias);

/** Why the list can't be saved, per row (null: the row is fine). */
function aliasProblems(rows: PathAlias[]): (string | null)[] {
  return rows.map((row, i) => {
    const own = aliasProblem(row);
    if (own) return own;
    return rows.findIndex((other) => other.prefix === row.prefix) < i
      ? `"${row.prefix}" is used twice`
      : null;
  });
}

function AliasesSetting({
  aliases,
  onSave,
}: {
  aliases: PathAlias[];
  onSave: (aliases: PathAlias[]) => void;
}) {
  const [draft, setDraft] = useState<PathAlias[] | null>(null);
  const rows = draft ?? aliases;
  const problems = aliasProblems(rows);

  const edit = (next: PathAlias[]) => {
    setDraft(next);
    if (aliasProblems(next).every((p) => p === null)) onSave(next);
  };
  const leave = (event: FocusEvent<HTMLFieldSetElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setDraft(null);
  };

  return (
    <fieldset className="settings-group" onBlur={leave}>
      <legend>Path aliases</legend>
      {rows.map((row, i) => {
        const error = problems[i] ?? null;
        return (
          <div key={i} className="settings-alias">
            <Input
              className="w-auto min-w-24 flex-1"
              aria-label={`Alias ${i + 1} prefix`}
              type="text"
              value={row.prefix}
              aria-invalid={error !== null || undefined}
              onChange={(e) =>
                edit(rows.map((r, j) => (j === i ? { ...r, prefix: e.target.value } : r)))
              }
            />
            <span aria-hidden="true">→</span>
            <Input
              className="w-auto min-w-24 flex-1"
              aria-label={`Alias ${i + 1} folder`}
              type="text"
              value={row.target}
              aria-invalid={error !== null || undefined}
              onChange={(e) =>
                edit(rows.map((r, j) => (j === i ? { ...r, target: e.target.value } : r)))
              }
            />
            <Button
              variant="ghost"
              size="xs"
              aria-label={`Remove alias ${i + 1}`}
              onClick={() => edit(rows.filter((_, j) => j !== i))}
            >
              Remove
            </Button>
            {error ? (
              <small role="alert" className="settings-error">
                Alias {i + 1}: {error}
              </small>
            ) : null}
          </div>
        );
      })}
      <Button
        variant="outline"
        size="sm"
        className="justify-self-start"
        onClick={() => setDraft([...rows, { prefix: '', target: '' }])}
      >
        Add alias
      </Button>
      <small>A prefix and a folder both end in "/", such as "@/" and "src/".</small>
    </fieldset>
  );
}

function GlobalStylesSetting({
  value,
  cssFiles,
  automatic,
  onSave,
}: {
  value: ProjectSettings['globalStyles'];
  cssFiles: AppPath[];
  /** What 'auto' picks now, used as the starting point when the owner chooses the files. */
  automatic: AppPath[];
  onSave: (value: ProjectSettings['globalStyles']) => void;
}) {
  const name = useId();
  const chosen = value === 'auto' ? [] : value;
  const available = cssFiles.filter((path) => !chosen.includes(path));
  const move = (from: number, to: number) => {
    const next = [...chosen];
    const [item] = next.splice(from, 1);
    if (item === undefined) return;
    next.splice(to, 0, item);
    onSave(next);
  };

  return (
    <fieldset className="settings-group">
      <legend>Global stylesheets</legend>
      <label className="settings-choice">
        <Radio name={name} checked={value === 'auto'} onChange={() => onSave('auto')} />
        Auto
      </label>
      <label className="settings-choice">
        <Radio
          name={name}
          checked={value !== 'auto'}
          onChange={() => onSave(value === 'auto' ? automatic : value)}
        />
        Choose files
      </label>
      {value === 'auto' ? (
        <small>Every uploaded CSS file that nothing imports, sorted by path.</small>
      ) : (
        <>
          {chosen.length === 0 ? <small>No stylesheets are applied to every screen.</small> : null}
          <ol className="settings-styles" aria-label="Global stylesheets in order">
            {chosen.map((path, i) => (
              <li key={path}>
                <span>{path}</span>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={`Move ${path} up`}
                  disabled={i === 0}
                  onClick={() => move(i, i - 1)}
                >
                  Up
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={`Move ${path} down`}
                  disabled={i === chosen.length - 1}
                  onClick={() => move(i, i + 1)}
                >
                  Down
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={`Remove ${path}`}
                  onClick={() => onSave(chosen.filter((p) => p !== path))}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ol>
          {available.length > 0 ? (
            <NativeSelect
              aria-label="Add a stylesheet"
              value=""
              onChange={(e) => {
                if (e.target.value) onSave([...chosen, e.target.value]);
              }}
            >
              <option value="">Add a stylesheet…</option>
              {available.map((path) => (
                <option key={path} value={path}>
                  {path}
                </option>
              ))}
            </NativeSelect>
          ) : null}
        </>
      )}
    </fieldset>
  );
}

/**
 * The project's settings. Every valid edit is saved at once (and can be undone); an invalid one
 * shows its message beside the field and isn't saved. Changed aliases re-run the analysis, and
 * the preview reads Tailwind and the stylesheets from the same settings.
 */
export function Settings() {
  const store = useEditorStore();
  const project = useEditorState((s) => s.project);
  const analysis = useEditorState((s) => s.analysis);
  const { settings } = project;
  const tailwindId = useId();

  const save = (patch: Partial<ProjectSettings>) => {
    store.updateSettings(patch);
  };
  const cssFiles = project.files.filter((f) => f.kind === 'css').map((f) => f.path);

  return (
    <section aria-label="Project settings" className="settings">
      <TextSetting
        label="Project name"
        value={project.name}
        validate={(text) => problemOf(projectNameSchema, text)}
        onSave={(name) => store.renameProject(name)}
      />
      <TextSetting
        label="Components folder"
        hint="Where uploads go by default. Files already uploaded stay where they are."
        value={settings.componentsDir}
        validate={(text) => problemOf(appPathSchema, text)}
        onSave={(componentsDir) => save({ componentsDir })}
      />
      <TextSetting
        label="Screens folder"
        hint="Where exported screens go."
        value={settings.screensDir}
        validate={(text) => problemOf(appPathSchema, text)}
        onSave={(screensDir) => save({ screensDir })}
      />
      <AliasesSetting aliases={settings.aliases} onSave={(aliases) => save({ aliases })} />
      <Field
        label="Tailwind"
        hint='Auto turns it on when an uploaded CSS file has @import "tailwindcss".'
        error={null}
        id={tailwindId}
      >
        <NativeSelect
          id={tailwindId}
          value={settings.tailwind}
          onChange={(e) => save({ tailwind: e.target.value as ProjectSettings['tailwind'] })}
        >
          <option value="auto">Auto</option>
          <option value="on">On</option>
          <option value="off">Off</option>
        </NativeSelect>
      </Field>
      <GlobalStylesSetting
        value={settings.globalStyles}
        cssFiles={cssFiles}
        automatic={globalStylesheets(project, analysis?.styles ?? [])}
        onSave={(globalStyles) => save({ globalStyles })}
      />
    </section>
  );
}
