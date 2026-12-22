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
 * Everything POST /api/export answers with, computed in memory from the request alone. The
 * files are analyzed again, so nothing the client says about a component is trusted.
 */
export async function exportScreen(request: ExportRequest): Promise<ExportResponse> {
  const { files, assetPaths, settings, screen } = request;
  const { aliases } = settings;
  const { components, readable } = readComponents({ files, assetPaths, aliases });
  const { root, warnings } = fitScreen(screen.root, components);
  const { path, componentName, content } = await screenFile(settings, { ...screen, root });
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

/** The body checked against ExportRequest, or 422 VALIDATION_ERROR. */
function parseRequest(payload: unknown): ExportRequest {
  try {
    return validate(exportRequestSchema, payload);
  } catch (error) {
    // Zod overflows the stack collecting a great many issues: the body is still just invalid.
    if (error instanceof RangeError) throw invalidBody('is not valid');
    throw error;
  }
}

/**
 * The 'export' job. The body is checked here, in the worker, and not by the route: checking a
 * 5 MB screen of invalid entries takes more memory than the server has, and a worker's is
 * capped. Its refusals are returned, because a thrown error doesn't cross to the main thread.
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

/** Loads Prettier's parser and printer, so a worker's first export doesn't pay for them. */
export async function warmUpExport(): Promise<void> {
  await screenFile(defaultSettings(), {
    id: 'warm-up',
    name: 'Warm up',
    frame: { width: 390, height: 844 },
    root: {
      type: 'group',
      id: 'warm-up',
      direction: 'column',
      gap: 0,
      padding: 0,
      align: 'stretch',
      justify: 'start',
      wrap: false,
      grow: false,
      children: [],
    },
  });
}
