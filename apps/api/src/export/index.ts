import {
  LIMITS,
  defaultSettings,
  exportRequestSchema,
  type ApiErrorCode,
  type AppPath,
  type Diagnostic,
  type ExportRequest,
  type ExportResponse,
} from '@screen-compiler/shared';
import { readComponents } from '../analyze/index.ts';
import { ApiFailure, invalidBody, validate } from '../errors.ts';
import { serializeWithin } from '../jobs/result.ts';
import { fitScreen } from './fit.ts';
import { screenFile } from './screenFile.ts';
import { typecheck } from './typecheck.ts';

/** What the 'export' job answers: the response as JSON, or the error the client gets. */
export type ExportOutcome =
  | { json: string }
  | { refused: { code: ApiErrorCode; message: string; details?: Record<string, unknown> } };

const onLineOne = (
  path: AppPath,
  severity: Diagnostic['severity'],
  message: string,
): Diagnostic => ({ path, line: 1, column: 1, severity, message });

/**
 * An export, one step at a time: the analysis, then the fitted and formatted screen file, then
 * the type check. Each `yield` ends a step, and the response is what it returns. A real export
 * runs it through; a worker's warm-up runs it on WARM_UP_EXPORT and can stop between steps.
 */
async function* exportSteps(request: ExportRequest): AsyncGenerator<void, ExportResponse> {
  const { files, assetPaths, settings, screen } = request;
  const { aliases } = settings;
  const { components, readable } = readComponents({ files, assetPaths, aliases });
  yield;
  const { root, warnings } = fitScreen(screen.root, components);
  const { path, componentName, content } = await screenFile(settings, { ...screen, root });
  yield;
  return {
    path,
    componentName,
    code: content,
    diagnostics: [
      ...warnings.map((message) => onLineOne(path, 'warning', message)),
      ...typecheck({ files: readable, assetPaths, aliases }, { path, content }),
    ],
  };
}

/**
 * Everything POST /api/export answers with, computed in memory from the request alone. The
 * files are analyzed again, so nothing the client says about a component is trusted.
 */
export async function exportScreen(request: ExportRequest): Promise<ExportResponse> {
  const steps = exportSteps(request);
  for (;;) {
    const step = await steps.next();
    if (step.done) return step.value;
  }
}

/** The body checked against ExportRequest, or 422 VALIDATION_ERROR. */
function parseRequest(payload: unknown): ExportRequest {
  try {
    return validate(exportRequestSchema, payload);
  } catch (error) {
    // Zod overflows the stack collecting a record’s great many issues: the body is just invalid.
    if (error instanceof RangeError) throw invalidBody('is not valid');
    throw error;
  }
}

/**
 * The 'export' job. The body is checked here, in the worker, and not by the route: a screen of
 * invalid entries takes hundreds of MB to check, and a worker's memory is capped. Its refusals
 * are returned, because a thrown error doesn't cross to the main thread.
 */
export async function exportJob(payload: unknown): Promise<ExportOutcome> {
  try {
    const response = await exportScreen(parseRequest(payload));
    return { json: serializeWithin(response, LIMITS.maxResponseBytes) };
  } catch (error) {
    if (!(error instanceof ApiFailure)) throw error;
    const { code, message, details } = error;
    return { refused: { code, message, details } };
  }
}

/** A one-component screen in a one-file project, exported to warm a worker up. */
export const WARM_UP_EXPORT: ExportRequest = {
  files: [
    {
      kind: 'source',
      path: 'src/WarmUp.tsx',
      content: [
        "import type { ReactNode } from 'react';",
        '',
        'export interface WarmUpProps {',
        '  title: string;',
        '  count?: number;',
        '  open?: boolean;',
        "  tone?: 'quiet' | 'loud';",
        '  children?: ReactNode;',
        '}',
        '',
        'export function WarmUp({ title, children }: WarmUpProps) {',
        '  return (',
        '    <section>',
        '      <h2>{title}</h2>',
        '      {children}',
        '    </section>',
        '  );',
        '}',
        '',
      ].join('\n'),
    },
  ],
  assetPaths: [],
  settings: defaultSettings(),
  screen: {
    id: 'warm-up',
    name: 'Warm up',
    frame: { width: 390, height: 844 },
    root: {
      type: 'group',
      id: 'warm-up-root',
      direction: 'column',
      gap: 0,
      padding: 0,
      align: 'stretch',
      justify: 'start',
      wrap: false,
      grow: false,
      children: [
        {
          type: 'instance',
          id: 'warm-up-card',
          component: { file: 'src/WarmUp.tsx', exportName: 'WarmUp' },
          props: {
            title: { kind: 'string', value: 'Warm up' },
            count: { kind: 'number', value: 1 },
            open: { kind: 'boolean', value: true },
            tone: { kind: 'enum', value: 'loud' },
          },
          children: 'Ready',
          grow: false,
        },
      ],
    },
  },
};

/**
 * The steps of an export of WARM_UP_EXPORT. Run through, they load and compile the analysis,
 * Prettier and the type checker, so a worker's first real export doesn't pay for them: in a
 * replacement worker without them, the largest fixture export took half as long again (#157).
 */
export function warmUpExport(): AsyncGenerator<void, ExportResponse> {
  return exportSteps(WARM_UP_EXPORT);
}
