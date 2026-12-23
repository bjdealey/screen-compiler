import { useId, useState, type ReactNode } from 'react';
import { Checkbox, Input, NativeSelect } from '../ui/fields.tsx';

/** A labelled row: the label, the control, and the error under it. */
export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
}: {
  label: ReactNode;
  htmlFor: string;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="inspector-field">
      <label htmlFor={htmlFor}>{label}</label>
      {hint}
      {children}
      {error ? (
        <p role="alert" className="inspector-error" id={`${htmlFor}-error`}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

export interface NumberRule {
  min?: number;
  max?: number;
  integer?: boolean;
  /** Empty text unsets the value instead of being an error. */
  allowEmpty?: boolean;
}

type Parsed = { ok: true; value: number | null } | { ok: false; error: string };

function parseNumber(text: string, rule: NumberRule): Parsed {
  if (text.trim() === '') {
    return rule.allowEmpty ? { ok: true, value: null } : { ok: false, error: 'Enter a number.' };
  }
  const n = Number(text);
  if (!Number.isFinite(n)) return { ok: false, error: 'Enter a number.' };
  if (rule.integer && !Number.isInteger(n)) return { ok: false, error: 'Enter a whole number.' };
  const { min, max } = rule;
  if ((min !== undefined && n < min) || (max !== undefined && n > max)) {
    const range =
      min !== undefined && max !== undefined
        ? `from ${min} to ${max}`
        : min !== undefined
          ? `of at least ${min}`
          : `of at most ${max}`;
    return { ok: false, error: `Enter a number ${range}.` };
  }
  return { ok: true, value: n };
}

/**
 * A number field. What's typed is kept while it is half-written ("-", "1."); only a number
 * that passes `rule` is passed on, and the text that doesn't is flagged.
 */
export function NumberField({
  label,
  hint,
  value,
  rule,
  onChange,
}: {
  label: ReactNode;
  hint?: ReactNode;
  value: number | undefined;
  rule: NumberRule;
  /** Called with each valid number as it's typed, or null for empty text when allowed. */
  onChange: (value: number | null) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<{ text: string; base: number | undefined } | null>(null);

  const shown = value === undefined ? '' : String(value);
  const parsed = draft ? parseNumber(draft.text, rule) : null;
  // A draft stands while the store agrees with it. Once something else changed the value
  // (undo, another node), the store wins.
  const keep =
    draft !== null &&
    parsed !== null &&
    (parsed.ok ? (parsed.value ?? undefined) === value : draft.base === value);
  const text = keep ? draft.text : shown;
  const error = keep && parsed && !parsed.ok ? parsed.error : null;

  return (
    <Field label={label} htmlFor={id} hint={hint} error={error}>
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        step={rule.integer ? 1 : 'any'}
        min={rule.min}
        max={rule.max}
        value={text}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => {
          const next = event.target.value;
          setDraft({ text: next, base: value });
          const result = parseNumber(next, rule);
          if (result.ok) onChange(result.value);
        }}
      />
    </Field>
  );
}

/** A text field whose every keystroke goes to `onChange`. */
export function TextField({
  label,
  hint,
  value,
  onChange,
}: {
  label: ReactNode;
  hint?: ReactNode;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <Input id={id} type="text" value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

export function CheckboxField({
  label,
  hint,
  checked,
  onChange,
}: {
  label: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="inspector-field inspector-check">
      <Checkbox id={id} checked={checked} onCheckedChange={(next) => onChange(next)} />
      <label htmlFor={id}>{label}</label>
      {hint}
    </div>
  );
}

export function SelectField({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: ReactNode;
  hint?: ReactNode;
  /** The chosen option's value, or '' for none. */
  value: string;
  options: { value: string; label: string; disabled?: boolean }[];
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </NativeSelect>
    </Field>
  );
}
