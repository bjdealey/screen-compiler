import {
  CONTRACT_HEADER,
  CONTRACT_VERSION,
  analyzeResponseSchema,
  apiErrorSchema,
  type AnalyzeRequest,
  type AnalyzeResponse,
  type PathAlias,
  type ProjectFile,
  type TextFile,
} from '@screen-compiler/shared';

/** What analyze() needs from a project: its files and path aliases. */
export interface AnalyzeInput {
  files: ProjectFile[];
  settings: { aliases: PathAlias[] };
}

export type AnalyzeResult =
  | { status: 'ok'; response: AnalyzeResponse }
  /** The API has a newer contract: the owner should reload the editor. */
  | { status: 'outdated' }
  | { status: 'error'; message: string };

export interface ClientOptions {
  fetch?: typeof fetch;
  /** Waits this many seconds. Tests inject one that doesn't wait. */
  sleep?: (seconds: number) => Promise<void>;
  url?: string;
}

export const ANALYZE_URL = '/api/analyze';
const DEFAULT_RETRY_SECONDS = 1;
const MAX_RETRY_SECONDS = 30;

const defaultSleep = (seconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, seconds * 1000));

/** The request body: text files and asset paths only, so asset data never leaves the browser. */
export function buildAnalyzeRequest(input: AnalyzeInput): AnalyzeRequest {
  const files: TextFile[] = [];
  const assetPaths: string[] = [];
  for (const file of input.files) {
    if (file.kind === 'asset') assetPaths.push(file.path);
    else files.push(file);
  }
  return { files, assetPaths, aliases: input.settings.aliases };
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

type Attempt =
  { kind: 'done'; result: AnalyzeResult } | { kind: 'retry'; seconds: number; message: string };

async function attempt(doFetch: typeof fetch, url: string, requestBody: string): Promise<Attempt> {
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
    const parsed = analyzeResponseSchema.safeParse(body);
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
 * Sends the project's text files to POST /api/analyze. On 429 or 503 it waits Retry-After and
 * tries once more. It never throws: every outcome is an AnalyzeResult.
 */
export async function analyze(
  input: AnalyzeInput,
  options: ClientOptions = {},
): Promise<AnalyzeResult> {
  const doFetch = options.fetch ?? ((...args) => fetch(...args));
  const sleep = options.sleep ?? defaultSleep;
  const url = options.url ?? ANALYZE_URL;
  const requestBody = JSON.stringify(buildAnalyzeRequest(input));

  const first = await attempt(doFetch, url, requestBody);
  if (first.kind === 'done') return first.result;

  await sleep(first.seconds);
  const second = await attempt(doFetch, url, requestBody);
  if (second.kind === 'done') return second.result;
  return { status: 'error', message: second.message };
}
