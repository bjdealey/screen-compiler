import { describe, expect, test, vi } from 'vitest';
import { CONTRACT_HEADER, type AnalyzeResponse, type ProjectFile } from '@screen-compiler/shared';
import { analyze, buildAnalyzeRequest } from './client.ts';

const files: ProjectFile[] = [
  {
    kind: 'source',
    path: 'src/components/Button.tsx',
    content: 'export const Button = () => null;',
  },
  { kind: 'css', path: 'src/index.css', content: 'body{}' },
  { kind: 'asset', path: 'src/logo.png', dataUrl: 'data:image/png;base64,AAAA' },
];
const input = { files, settings: { aliases: [{ prefix: '@/', target: 'src/' }] } };

const okBody: AnalyzeResponse = { components: [], modules: [], styles: [], diagnostics: [] };

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function apiError(code: string, message: string, details?: Record<string, unknown>) {
  return { error: { code, message, ...(details ? { details } : {}) } };
}

describe('buildAnalyzeRequest', () => {
  test('keeps text files, lists asset paths without their data, and adds aliases', () => {
    const request = buildAnalyzeRequest(input);
    expect(request.files.map((f) => f.path)).toEqual([
      'src/components/Button.tsx',
      'src/index.css',
    ]);
    expect(request.assetPaths).toEqual(['src/logo.png']);
    expect(request.aliases).toEqual([{ prefix: '@/', target: 'src/' }]);
    expect(JSON.stringify(request)).not.toContain('base64');
  });
});

describe('analyze', () => {
  test('sends the contract header and body, and parses the response', async () => {
    const fetchMock = vi.fn(async () => json(200, okBody));
    const result = await analyze(input, { fetch: fetchMock as unknown as typeof fetch });
    expect(result).toEqual({ status: 'ok', response: okBody });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/analyze');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers[CONTRACT_HEADER]).toBe('1');
    expect(headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual(buildAnalyzeRequest(input));
  });

  test('returns an error for a 200 that does not match the schema', async () => {
    const fetchMock = vi.fn(async () => json(200, { components: 'nope' }));
    const result = await analyze(input, { fetch: fetchMock as unknown as typeof fetch });
    expect(result.status).toBe('error');
  });

  test('returns an error when the request cannot be sent', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('network down');
    });
    const result = await analyze(input, { fetch: fetchMock as unknown as typeof fetch });
    expect(result.status).toBe('error');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('waits Retry-After seconds on 429, then tries once more', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(429, apiError('CLIENT_BUSY', 'Busy'), { 'Retry-After': '2' }))
      .mockResolvedValueOnce(json(200, okBody));
    const sleep = vi.fn(async () => {});
    const result = await analyze(input, { fetch: fetchMock as unknown as typeof fetch, sleep });
    expect(result).toEqual({ status: 'ok', response: okBody });
    expect(sleep).toHaveBeenCalledWith(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('retries once on 503 and then returns the error message', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(503, apiError('SERVER_BUSY', 'First'), { 'Retry-After': '5' }))
      .mockResolvedValueOnce(json(503, apiError('SERVER_BUSY', 'The server is busy.')));
    const sleep = vi.fn(async () => {});
    const result = await analyze(input, { fetch: fetchMock as unknown as typeof fetch, sleep });
    expect(result).toEqual({ status: 'error', message: 'The server is busy.' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(5);
  });

  test('falls back to details.retryAfter, then to one second, and caps long waits', async () => {
    const sleep = vi.fn(async () => {});
    const run = async (first: Response) => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce(json(200, okBody));
      await analyze(input, { fetch: fetchMock as unknown as typeof fetch, sleep });
    };
    await run(json(429, apiError('RATE_LIMITED', 'Slow down', { retryAfter: 7 })));
    await run(json(429, { not: 'an api error' }));
    await run(json(429, apiError('RATE_LIMITED', 'Slow down'), { 'Retry-After': '3600' }));
    expect(sleep.mock.calls.map((c) => (c as unknown as number[])[0])).toEqual([7, 1, 30]);
  });

  test('does not retry other errors, and uses a generic message for an unreadable body', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(422, apiError('VALIDATION_ERROR', 'Bad request body.')))
      .mockResolvedValueOnce(new Response('<html>oops</html>', { status: 500 }));
    const sleep = vi.fn(async () => {});
    const options = { fetch: fetchMock as unknown as typeof fetch, sleep };
    expect(await analyze(input, options)).toEqual({
      status: 'error',
      message: 'Bad request body.',
    });
    expect(await analyze(input, options)).toEqual({
      status: 'error',
      message: 'The server answered 500.',
    });
    expect(sleep).not.toHaveBeenCalled();
  });

  test('returns outdated for 409 CLIENT_OUTDATED, without retrying', async () => {
    const fetchMock = vi.fn(async () =>
      json(409, apiError('CLIENT_OUTDATED', 'Reload', { expected: 1 })),
    );
    const sleep = vi.fn(async () => {});
    const result = await analyze(input, { fetch: fetchMock as unknown as typeof fetch, sleep });
    expect(result).toEqual({ status: 'outdated' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});
