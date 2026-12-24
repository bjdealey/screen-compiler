import { useId, useState, type ReactNode } from 'react';
import type { JsonValue, PropSpec, PropValue } from '@screen-compiler/shared';
import { Button } from '../ui/button.tsx';
import { Textarea } from '../ui/fields.tsx';
import { CheckboxField, Field, NumberField, SelectField, TextField } from './fields.tsx';

export interface PropControlProps {
  spec: PropSpec;
  /** The instance's value for the prop, or undefined while it is unset. */
  value: PropValue | undefined;
  /** The prop is required, has no value and none can be built. */
  needsValue: boolean;
  /** Sets the prop, or unsets it with null. */
  onChange: (value: PropValue | null) => void;
}

/** The kinds that get a control. The rest are shown, not edited. */
const EDITABLE = new Set<PropSpec['kind']>(['string', 'node', 'number', 'boolean', 'enum', 'json']);

/** One prop of the selected instance: its name, type and notes, and a control that fits its kind. */
export function PropControl(props: PropControlProps) {
  const { spec, value, needsValue, onChange } = props;
  const notesId = useId();
  const notes = (
    <div className="inspector-notes" id={notesId}>
      <code className="inspector-type">{spec.typeText}</code>
      {spec.description ? <p className="inspector-description">{spec.description}</p> : null}
      {needsValue ? <p className="inspector-problem">Needs a value</p> : null}
    </div>
  );
  const label = (
    <>
      {spec.name}
      {spec.required ? <span aria-hidden="true"> *</span> : null}
    </>
  );

  return (
    <li className="inspector-prop" data-prop={spec.name}>
      {EDITABLE.has(spec.kind) ? (
        <>
          <Control {...props} label={label} notes={notes} />
          {!spec.required && value !== undefined ? (
            <Button
              variant="ghost"
              size="xs"
              className="inspector-unset"
              aria-label={`Unset ${spec.name}`}
              onClick={() => onChange(null)}
            >
              Unset
            </Button>
          ) : null}
        </>
      ) : (
        <>
          <span className="inspector-label">{label}</span>
          {notes}
        </>
      )}
    </li>
  );
}

function Control({
  spec,
  value,
  onChange,
  label,
  notes,
}: PropControlProps & { label: ReactNode; notes: ReactNode }) {
  switch (spec.kind) {
    case 'string':
    case 'node':
      return (
        <TextField
          label={label}
          hint={notes}
          value={value?.kind === spec.kind ? value.value : ''}
          onChange={(text) => onChange({ kind: spec.kind as 'string' | 'node', value: text })}
        />
      );
    case 'number':
      return (
        <NumberField
          label={label}
          hint={notes}
          value={value?.kind === 'number' ? value.value : undefined}
          rule={{ allowEmpty: !spec.required }}
          onChange={(n) => onChange(n === null ? null : { kind: 'number', value: n })}
        />
      );
    case 'boolean':
      return (
        <CheckboxField
          label={label}
          hint={notes}
          checked={value?.kind === 'boolean' && value.value}
          onChange={(checked) => onChange({ kind: 'boolean', value: checked })}
        />
      );
    case 'enum': {
      const options = spec.options ?? [];
      const at = value?.kind === 'enum' ? options.findIndex((o) => o === value.value) : -1;
      const choices = options.map((o, i) => ({ value: String(i), label: String(o) }));
      if (at < 0) {
        choices.unshift({ value: '', label: spec.required ? 'Choose a value' : 'Not set' });
      } else if (!spec.required) {
        choices.unshift({ value: '', label: 'Not set' });
      }
      return (
        <SelectField
          label={label}
          hint={notes}
          value={at < 0 ? '' : String(at)}
          options={choices}
          onChange={(chosen) => {
            const option = options[Number(chosen)];
            if (chosen === '' || option === undefined) onChange(null);
            else onChange({ kind: 'enum', value: option });
          }}
        />
      );
    }
    case 'json':
      return (
        <JsonField
          label={label}
          hint={notes}
          value={value?.kind === 'json' ? value.value : undefined}
          optional={!spec.required}
          onChange={(json) => onChange(json === undefined ? null : { kind: 'json', value: json })}
        />
      );
    default:
      return null;
  }
}

type JsonParsed = { ok: true; value: JsonValue | undefined } | { ok: false; error: string };

function parseJson(text: string, optional: boolean): JsonParsed {
  if (text.trim() === '') {
    return optional ? { ok: true, value: undefined } : { ok: false, error: 'Enter JSON.' };
  }
  try {
    return { ok: true, value: JSON.parse(text) as JsonValue };
  } catch {
    return { ok: false, error: "This isn't valid JSON, so it hasn't been applied." };
  }
}

const show = (value: JsonValue | undefined) =>
  value === undefined ? '' : JSON.stringify(value, null, 2);

/**
 * A JSON editor. Text that parses goes to `onChange` as it's typed; text that doesn't is kept in
 * the box with an error and never reaches the store.
 */
function JsonField({
  label,
  hint,
  value,
  optional,
  onChange,
}: {
  label: ReactNode;
  hint: ReactNode;
  value: JsonValue | undefined;
  optional: boolean;
  onChange: (value: JsonValue | undefined) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<{ text: string; base: string } | null>(null);
  const stored = show(value);
  const parsed = draft ? parseJson(draft.text, optional) : null;
  const keep =
    draft !== null &&
    parsed !== null &&
    (parsed.ok ? show(parsed.value) === stored : draft.base === stored);
  const text = keep ? draft.text : stored;
  const error = keep && parsed && !parsed.ok ? parsed.error : null;

  return (
    <Field label={label} htmlFor={id} hint={hint} error={error}>
      <Textarea
        className="font-mono"
        id={id}
        rows={5}
        spellCheck={false}
        value={text}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => {
          const next = event.target.value;
          setDraft({ text: next, base: stored });
          const result = parseJson(next, optional);
          if (result.ok) onChange(result.value);
        }}
      />
    </Field>
  );
}
