import './zodConfig.ts';
import { z } from 'zod';
import { compiledModuleSchema, compiledStyleSchema, type CompiledModule } from './api.ts';
import type { ComponentSpec, CompiledStyle } from './api.ts';
import { appPathSchema, componentRefSchema, screenSchema } from './project.ts';
import type { AppPath, NodeId, Screen } from './project.ts';

/** The version of the editor <-> preview frame protocol. A message with another one is dropped. */
export const PREVIEW_PROTOCOL = 1;

export type EditorToPreview =
  | {
      type: 'load'; // once per frame, after 'ready'
      protocol: 1;
      modules: CompiledModule[];
      styles: CompiledStyle[];
      globalStyles: AppPath[]; // applied first, in this order
      assets: Record<AppPath, string>; // data URLs for images and fonts
      components: Pick<ComponentSpec, 'ref' | 'name' | 'unresolvedImports'>[];
      tailwind: boolean; // if true, styles with tailwind: true go to the Tailwind runtime
    }
  | {
      type: 'render'; // after every edit; cheap, never reloads modules
      protocol: 1;
      revision: number; // increases by one with each render message
      screen: Screen;
      mode: 'edit' | 'clean';
    }
  | { type: 'scrollBy'; protocol: 1; dx: number; dy: number }; // wheel over the edit overlay

export type PreviewToEditor =
  | { type: 'ready'; protocol: 1 } // sent once, on start
  | {
      type: 'rendered';
      protocol: 1;
      revision: number; // the render it reflects
      scroll: { x: number; y: number; width: number; height: number }; // scroll position and size
      rects: { id: NodeId; x: number; y: number; width: number; height: number }[]; // edit mode only; relative to the frame's viewport
    }
  | { type: 'renderError'; protocol: 1; nodeId: NodeId; message: string }
  | { type: 'loadError'; protocol: 1; path: AppPath; message: string };

const protocolSchema = z.literal(PREVIEW_PROTOCOL);
const nodeIdSchema = z.string().min(1).max(100);

export const editorToPreviewSchema: z.ZodType<EditorToPreview> = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('load'),
    protocol: protocolSchema,
    modules: z.array(compiledModuleSchema),
    styles: z.array(compiledStyleSchema),
    globalStyles: z.array(appPathSchema),
    assets: z.record(appPathSchema, z.string()),
    components: z.array(
      z.strictObject({
        ref: componentRefSchema,
        name: z.string().min(1),
        unresolvedImports: z.array(z.string()),
      }),
    ),
    tailwind: z.boolean(),
  }),
  z.strictObject({
    type: z.literal('render'),
    protocol: protocolSchema,
    revision: z.number().int().min(0),
    screen: screenSchema,
    mode: z.enum(['edit', 'clean']),
  }),
  z.strictObject({
    type: z.literal('scrollBy'),
    protocol: protocolSchema,
    dx: z.number(),
    dy: z.number(),
  }),
]);

export const previewToEditorSchema: z.ZodType<PreviewToEditor> = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('ready'), protocol: protocolSchema }),
  z.strictObject({
    type: z.literal('rendered'),
    protocol: protocolSchema,
    revision: z.number().int().min(0),
    scroll: z.strictObject({
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number(),
    }),
    rects: z.array(
      z.strictObject({
        id: nodeIdSchema,
        x: z.number(),
        y: z.number(),
        width: z.number(),
        height: z.number(),
      }),
    ),
  }),
  z.strictObject({
    type: z.literal('renderError'),
    protocol: protocolSchema,
    nodeId: nodeIdSchema,
    message: z.string(),
  }),
  z.strictObject({
    type: z.literal('loadError'),
    protocol: protocolSchema,
    path: appPathSchema,
    message: z.string(),
  }),
]);

/** Parses data from `postMessage`. Returns null for anything that isn't a valid message. */
export function parseEditorToPreview(data: unknown): EditorToPreview | null {
  const result = editorToPreviewSchema.safeParse(data);
  return result.success ? result.data : null;
}

/** Parses data from `postMessage`. Returns null for anything that isn't a valid message. */
export function parsePreviewToEditor(data: unknown): PreviewToEditor | null {
  const result = previewToEditorSchema.safeParse(data);
  return result.success ? result.data : null;
}
