import type { GroupNode } from '@screen-compiler/shared';
import type { GroupSettingsPatch } from '../project/store.ts';
import { CheckboxField, NumberField, SelectField } from './fields.tsx';

const SPACING = { min: 0, max: 256, integer: true } as const;

const pick = <T extends string>(values: readonly T[]) =>
  values.map((v) => ({ value: v, label: v }));

const DIRECTIONS = ['row', 'column'] as const;
const ALIGNS = ['start', 'center', 'end', 'stretch'] as const;
const JUSTIFIES = ['start', 'center', 'end', 'space-between'] as const;

function oneOf<T extends string>(values: readonly T[], value: string): T | null {
  return values.find((v) => v === value) ?? null;
}

/** The settings of a group: how its children are laid out. */
export function GroupSettings({
  group,
  onChange,
}: {
  group: GroupNode;
  onChange: (patch: GroupSettingsPatch) => void;
}) {
  return (
    <div className="inspector-group">
      <SelectField
        label="Direction"
        value={group.direction}
        options={pick(DIRECTIONS)}
        onChange={(v) => {
          const direction = oneOf(DIRECTIONS, v);
          if (direction) onChange({ direction });
        }}
      />
      <NumberField
        label="Gap (px)"
        value={group.gap}
        rule={SPACING}
        onChange={(gap) => gap !== null && onChange({ gap })}
      />
      <NumberField
        label="Padding (px)"
        value={group.padding}
        rule={SPACING}
        onChange={(padding) => padding !== null && onChange({ padding })}
      />
      <SelectField
        label="Align"
        value={group.align}
        options={pick(ALIGNS)}
        onChange={(v) => {
          const align = oneOf(ALIGNS, v);
          if (align) onChange({ align });
        }}
      />
      <SelectField
        label="Justify"
        value={group.justify}
        options={pick(JUSTIFIES)}
        onChange={(v) => {
          const justify = oneOf(JUSTIFIES, v);
          if (justify) onChange({ justify });
        }}
      />
      <CheckboxField label="Wrap" checked={group.wrap} onChange={(wrap) => onChange({ wrap })} />
    </div>
  );
}
