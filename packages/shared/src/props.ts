import { z } from 'zod';

export type PropKind =
  | 'string'
  | 'number'
  | 'boolean'
  | 'enum'
  | 'node'
  | 'element'
  | 'function'
  | 'json'
  | 'unsupported';

export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export type PropValue =
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: number } // finite only
  | { kind: 'boolean'; value: boolean }
  | { kind: 'enum'; value: string | number } // must be one of the PropSpec's options
  | { kind: 'node'; value: string } // text
  | { kind: 'element' } // <></>
  | { kind: 'function'; isAsync: boolean; returns?: JsonValue } // returns absent = () => {}
  | { kind: 'json'; value: JsonValue };

// z.number() already refuses NaN and +/-Infinity.
export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.null(),
    z.boolean(),
    z.number(),
    z.string(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

export const propValueSchema: z.ZodType<PropValue> = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('string'), value: z.string() }),
  z.strictObject({ kind: z.literal('number'), value: z.number() }),
  z.strictObject({ kind: z.literal('boolean'), value: z.boolean() }),
  z.strictObject({ kind: z.literal('enum'), value: z.union([z.string(), z.number()]) }),
  z.strictObject({ kind: z.literal('node'), value: z.string() }),
  z.strictObject({ kind: z.literal('element') }),
  z.strictObject({
    kind: z.literal('function'),
    isAsync: z.boolean(),
    returns: jsonValueSchema.optional(),
  }),
  z.strictObject({ kind: z.literal('json'), value: jsonValueSchema }),
]);
