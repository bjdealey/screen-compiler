import {
  CONTRACT_HEADER,
  CONTRACT_VERSION,
  analyzeResponseSchema,
  apiErrorSchema,
  exportResponseSchema,
  type AnalyzeRequest,
  type AnalyzeResponse,
  type ExportRequest,
  type ExportResponse,
  type PathAlias,
  type ProjectFile,
  type ProjectSettings,
  type Screen,
  type TextFile,
} from '@screen-compiler/shared';

/** What analyze() needs from a project: its files and path aliases. */
export interface AnalyzeInput {
  files: ProjectFile[];
  settings: { aliases: PathAlias[] };
}

/** What exportScreen() needs: the project's files and settings, and one of its screens. */
export interface ExportInput {
  files: ProjectFile[];
  settings: ProjectSettings;
  screen: Screen;
}

export type ApiResult<Reply> =
  | { status: 'ok'; response: Reply }
  /** The API has a newer contract: the owner should reload the editor. */
  | { status: 'outdated' }
  | { status: 'error'; message: string };

export type AnalyzeResult = ApiResult<AnalyzeResponse>;
export type ExportResult = ApiResult<ExportResponse>;

export interface ClientOptions {
  fetch?: typeof fetch;
  /** Waits this many seconds. Tests inject one that doesn't wait. */
  sleep?: (seconds: number) => Promise<void>;
  url?: string;
}

export const ANALYZE_URL = '/api/analyze';
export const EXPORT_URL = '/api/export';
const DEFAULT_RETRY_SECONDS = 1;
const MAX_RETRY_SECONDS = 30;

const defaultSleep = (seconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, seconds * 1000));

/** Text files and asset paths only, so asset data never leaves the browser. */
function splitFiles(all: ProjectFile[]): { files: TextFile[]; assetPaths: string[] } {
  const files: TextFile[] = [];
  const assetPaths: string[] = [];
  for (const file of all) {
    if (file.kind === 'asset') assetPaths.push(file.path);
    else files.push(file);
  }
  return { files, assetPaths };
}

export function buildAnalyzeRequest(input: AnalyzeInput): AnalyzeRequest {
  return { ...splitFiles(input.files), aliases: input.settings.aliases };
}

export function buildExportRequest({ files, settings, screen }: ExportInput): ExportRequest {
  return { ...splitFiles(files), settings, screen };
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function retryAfterSeconds(response: Response, body: unknown): number {
  const header = Number(response.headers.get('Retry-After'));
  let seconds = DEFAULT_RETRY_SECONDS;
  if (response.headers.get('Retry-After') !== null && Number.isFinite(header) && header >= 0) {
    seconds = header;
  } else {
    const parsed = apiErrorSchema.safeParse(body);
    const detail = parsed.success ? parsed.data.error.details?.retryAfter : undefined;
    if (typeof detail === 'number' && Number.isFinite(detail) && detail >= 0) seconds = detail;
  }
  return Math.min(seconds, MAX_RETRY_SECONDS);
}

/** Reads a 200's body, the way a zod schema does. */
interface ReplySchema<Reply> {
  safeParse: (body: unknown) => { success: true; data: Reply } | { success: false };
}

type Attempt<Reply> =
  { kind: 'done'; result: ApiResult<Reply> } | { kind: 'retry'; seconds: number; message: string };

async function attempt<Reply>(
  doFetch: typeof fetch,
  url: string,
  requestBody: string,
  schema: ReplySchema<Reply>,
): Promise<Attempt<Reply>> {
  let response: Response;
  try {
    response = await doFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [CONTRACT_HEADER]: String(CONTRACT_VERSION),
      },
      body: requestBody,
    });
  } catch {
    return {
      kind: 'done',
      result: { status: 'error', message: "Couldn't reach the server. Check your connection." },
    };
  }

  const body = await readJson(response);

  if (response.ok) {
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return {
        kind: 'done',
        result: { status: 'error', message: 'The server sent a reply the editor cannot read.' },
      };
    }
    return { kind: 'done', result: { status: 'ok', response: parsed.data } };
  }

  const error = apiErrorSchema.safeParse(body);
  if (response.status === 409 && error.success && error.data.error.code === 'CLIENT_OUTDATED') {
    return { kind: 'done', result: { status: 'outdated' } };
  }
  const message = error.success
    ? error.data.error.message
    : `The server answered ${response.status}.`;
  if (response.status === 429 || response.status === 503) {
    return { kind: 'retry', seconds: retryAfterSeconds(response, body), message };
  }
  return { kind: 'done', result: { status: 'error', message } };
}

/**
 * POSTs a request body. On 429 or 503 it waits Retry-After and tries once more. It never
 * throws: every outcome is an ApiResult.
 */
async function post<Reply>(
  url: string,
  request: AnalyzeRequest | ExportRequest,
  schema: ReplySchema<Reply>,
  options: ClientOptions,
): Promise<ApiResult<Reply>> {
  const doFetch = options.fetch ?? ((...args) => fetch(...args));
  const sleep = options.sleep ?? defaultSleep;
  const requestBody = JSON.stringify(request);

  const first = await attempt(doFetch, url, requestBody, schema);
  if (first.kind === 'done') return first.result;

  await sleep(first.seconds);
  const second = await attempt(doFetch, url, requestBody, schema);
  if (second.kind === 'done') return second.result;
  return { status: 'error', message: second.message };
}

/** Sends the project's text files to POST /api/analyze. */
export function analyze(input: AnalyzeInput, options: ClientOptions = {}): Promise<AnalyzeResult> {
  const url = options.url ?? ANALYZE_URL;
  return post(url, buildAnalyzeRequest(input), analyzeResponseSchema, options);
}

/** Asks POST /api/export for one screen's file. */
export function exportScreen(
  input: ExportInput,
  options: ClientOptions = {},
): Promise<ExportResult> {
  const url = options.url ?? EXPORT_URL;
  return post(url, buildExportRequest(input), exportResponseSchema, options);
}
