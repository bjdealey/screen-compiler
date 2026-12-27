import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, test } from 'vitest';
import { release } from '../../../scripts/release.ts';
import {
  CONTRACT_HEADER,
  CONTRACT_VERSION,
  analyzeRequestSchema,
  type ApiError,
} from '@screen-compiler/shared';
import { createApp, requestBody, type AppOptions } from './app.ts';
import { DEBUG_SENTRY_MESSAGE } from './routes/debugSentry.ts';

describe('/healthz', () => {
  test('reports the release it runs, and is never cached', async () => {
    const webDist = mkdtempSync(join(tmpdir(), 'web-dist-'));
    writeFileSync(join(webDist, 'index.html'), '<!doctype html>');
    writeFileSync(join(webDist, 'preview.html'), '<!doctype html>');
    const app = createApp({
      release: { sha: 'abc123', version: '1.2.3', environment: 'test' },
      webDist,
      pool: { warm: true, run: () => Promise.reject(new Error('no job runs here')) },
    });
    const res = await app.request('/healthz');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({
      status: 'ok',
      sha: 'abc123',
      version: '1.2.3',
      checks: { webDist: true, workers: true },
    });
  });
});

describe('release()', () => {
  const dir = mkdtempSync(join(tmpdir(), 'release-'));
  const info = pathToFileURL(join(dir, 'build-info.json'));
  const railway = { RAILWAY_GIT_COMMIT_SHA: 'railway1', RAILWAY_ENVIRONMENT_NAME: 'staging' };

  test('is dev in development with nothing to go on', () => {
    expect(release({}, info)).toMatchObject({ sha: 'dev', environment: 'development' });
  });

  test('uses build-info.json for release.yml builds (railway up sets no commit)', () => {
    writeFileSync(
      info,
      JSON.stringify({ sha: 'ci1', version: '9.9.9', environment: 'production' }),
    );
    expect(release({ RAILWAY_ENVIRONMENT_NAME: 'production' }, info)).toEqual({
      sha: 'ci1',
      version: '9.9.9',
      environment: 'production',
    });
  });

  test('prefers Railway’s commit on GitHub-triggered deploys, even if build-info.json exists', () => {
    writeFileSync(info, JSON.stringify({ sha: 'stale', environment: 'production' }));
    expect(release(railway, info)).toMatchObject({ sha: 'railway1', environment: 'staging' });
  });
});

const dev = { sha: 'x', version: '0.0.0', environment: 'test' };
const JSON_HEADERS = {
  'Content-Type': 'application/json',
  [CONTRACT_HEADER]: String(CONTRACT_VERSION),
};

/** An app with one route that validates its body the way /api/analyze will. */
function appWithRoute(options: Partial<AppOptions> = {}) {
  const app = createApp({ release: dev, ...options });
  app.post('/api/analyze', (c) =>
    c.json({ files: requestBody(c, analyzeRequestSchema).files.length }),
  );
  return app;
}

function post(
  app: ReturnType<typeof createApp>,
  body: string,
  headers: Record<string, string> = JSON_HEADERS,
) {
  return app.request('/api/analyze', { method: 'POST', headers, body });
}

const validBody = JSON.stringify({ files: [], assetPaths: [], aliases: [] });

async function errorOf(res: Response) {
  expect(res.headers.get('content-type')).toContain('application/json');
  return ((await res.json()) as ApiError).error;
}

describe('/api request checks', () => {
  test('answers a valid request, never cached and with no CORS headers', async () => {
    const res = await post(appWithRoute(), validBody);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ files: 0 });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect([...res.headers.keys()].filter((h) => h.startsWith('access-control-'))).toEqual([]);
  });

  test.each([
    ['missing', undefined],
    ['from an older editor', '1'],
    ['not a number', 'one'],
  ])('a contract header that is %s gets 409 CLIENT_OUTDATED', async (_name, value) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (value !== undefined) headers[CONTRACT_HEADER] = value;
    const res = await post(appWithRoute(), validBody, headers);
    expect(res.status).toBe(409);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const error = await errorOf(res);
    expect(error.code).toBe('CLIENT_OUTDATED');
    expect(error.details).toEqual({ expected: CONTRACT_VERSION });
  });

  test.each([undefined, 'text/plain', 'application/jsonp', 'application/json; charset=latin1'])(
    'content type %s gets 415 UNSUPPORTED_MEDIA_TYPE',
    async (type) => {
      const headers: Record<string, string> = { [CONTRACT_HEADER]: String(CONTRACT_VERSION) };
      if (type) headers['Content-Type'] = type;
      const res = await post(appWithRoute(), validBody, headers);
      expect(res.status).toBe(415);
      expect((await errorOf(res)).code).toBe('UNSUPPORTED_MEDIA_TYPE');
    },
  );

  test('accepts application/json with a UTF-8 charset', async () => {
    const headers = { ...JSON_HEADERS, 'Content-Type': 'application/json; charset=utf-8' };
    expect((await post(appWithRoute(), validBody, headers)).status).toBe(200);
  });

  test.each(['', '{not json', 'undefined'])('the body %j gets 400 INVALID_JSON', async (body) => {
    const res = await post(appWithRoute(), body);
    expect(res.status).toBe(400);
    const error = await errorOf(res);
    expect(error.code).toBe('INVALID_JSON');
    expect(JSON.stringify(error)).not.toContain('not json');
  });

  test('an unknown /api route gets 404 NOT_FOUND, even when the SPA is served', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'web-'));
    writeFileSync(join(dir, 'index.html'), '<html>spa</html>');
    const app = appWithRoute({ webDist: dir });
    for (const [method, path] of [
      ['GET', '/api/nope'],
      ['POST', '/api/nope'],
      ['GET', '/api/hello'],
      ['GET', '/api'],
      ['POST', '/api'],
    ] as const) {
      const res = await app.request(path, {
        method,
        headers: JSON_HEADERS,
        body: method === 'POST' ? '{}' : undefined,
      });
      expect(res.status, `${method} ${path}`).toBe(404);
      expect((await errorOf(res)).code).toBe('NOT_FOUND');
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    const page = await app.request('/anything');
    expect(await page.text()).toContain('spa');
  });

  test('a schema failure gets 422 VALIDATION_ERROR with its issues', async () => {
    const res = await post(
      appWithRoute(),
      JSON.stringify({ files: [{ kind: 'source', path: '/x' }] }),
    );
    expect(res.status).toBe(422);
    const error = await errorOf(res);
    expect(error.code).toBe('VALIDATION_ERROR');
    const issues = error.details?.issues as { path: string; message: string }[];
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.map((i) => i.path)).toContain('files.0.path');
    expect(issues.every((i) => typeof i.message === 'string')).toBe(true);
  });

  test('a 422 never repeats an unknown key or an invalid value from the body', async () => {
    const key = 'const secret = 42';
    const value = 'hunter2-not-a-path/../';
    const res = await post(
      appWithRoute(),
      JSON.stringify({
        files: [{ kind: 'source', path: value, content: 'x', [key]: 1 }],
        assetPaths: [value, 7],
        aliases: [],
      }),
    );
    expect(res.status).toBe(422);
    const text = await res.text();
    expect(text).toContain('VALIDATION_ERROR');
    expect(text).toContain('has a key this endpoint doesn’t take');
    expect(text).not.toContain(key);
    expect(text).not.toContain('secret');
    expect(text).not.toContain('hunter2');
  });

  test('an unexpected throw gets 500 INTERNAL_ERROR, reported, without its message', async () => {
    const seen: unknown[] = [];
    const app = createApp({ release: dev, onError: (e) => seen.push(e) });
    app.post('/api/boom', () => {
      throw new Error('secret detail');
    });
    const res = await app.request('/api/boom', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: '{}',
    });
    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const error = await errorOf(res);
    expect(error.code).toBe('INTERNAL_ERROR');
    expect(error.message.length).toBeGreaterThan(0);
    expect(JSON.stringify(error)).not.toContain('secret detail');
    expect(seen).toHaveLength(1);
  });

  test('documented failures are not reported to Sentry', async () => {
    const seen: unknown[] = [];
    const app = appWithRoute({ onError: (e) => seen.push(e) });
    await post(app, '{nope');
    await app.request('/api/nope', { headers: JSON_HEADERS });
    expect(seen).toEqual([]);
  });

  test('errors outside /api are still generic and uncached by /api rules only', async () => {
    const seen: unknown[] = [];
    const app = createApp({ release: dev, onError: (e) => seen.push(e) });
    app.get('/boom', () => {
      throw new Error('secret detail');
    });
    const res = await app.request('/boom');
    expect(res.headers.get('cache-control')).toBeNull();
    expect(res.status).toBe(500);
    const error = await errorOf(res);
    expect(error.code).toBe('INTERNAL_ERROR');
    expect(error.message.length).toBeGreaterThan(0);
    expect(JSON.stringify(error)).not.toContain('secret detail');
    expect(seen).toHaveLength(1);
  });
});

describe('/api limits through the app', () => {
  const small = { maxBodyBytes: 100, maxTextFiles: 2, maxFileBytes: 10 };
  const file = (path: string, content: string) => ({ kind: 'source', path, content });
  const body = (files: unknown[]) => JSON.stringify({ files, assetPaths: [], aliases: [] });

  test('a body at the size limit passes and one byte over gets 413 with the limit', async () => {
    const app = appWithRoute({ limits: small });
    const base = validBody; // 41 bytes
    const atLimit = base + ' '.repeat(100 - base.length);
    expect(atLimit.length).toBe(100);
    expect((await post(app, atLimit)).status).toBe(200);
    const res = await post(app, atLimit + ' ');
    expect(res.status).toBe(413);
    const error = await errorOf(res);
    expect(error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(error.details).toEqual({ limit: 100 });
  });

  test('refuses on Content-Length alone, before reading the body', async () => {
    const app = appWithRoute({ limits: small });
    const res = await post(app, validBody, { ...JSON_HEADERS, 'Content-Length': '101' });
    expect(res.status).toBe(413);
  });

  test('counts bytes, not characters', async () => {
    const app = appWithRoute({ limits: { ...small, maxBodyBytes: 60 } });
    const padded = validBody.slice(0, -1) + ',"x":"' + 'é'.repeat(8) + '"}';
    expect(padded.length).toBeLessThan(60);
    expect(new TextEncoder().encode(padded).length).toBeGreaterThan(60);
    expect((await post(app, padded)).status).toBe(413);
  });

  test('two text files pass and three get 413 with the file limit', async () => {
    const app = appWithRoute({ limits: { ...small, maxBodyBytes: 10_000 } });
    const files = [file('a.ts', 'a'), file('b.ts', 'b'), file('c.ts', 'c')];
    expect((await post(app, body(files.slice(0, 2)))).status).toBe(200);
    const res = await post(app, body(files));
    expect(res.status).toBe(413);
    const error = await errorOf(res);
    expect(error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(error.details).toEqual({ limit: 2 });
  });

  test('a file at its limit passes and one byte over gets 413 with its path', async () => {
    const app = appWithRoute({ limits: { ...small, maxBodyBytes: 10_000 } });
    expect((await post(app, body([file('a.ts', 'x'.repeat(10))]))).status).toBe(200);
    const res = await post(app, body([file('a.ts', 'x'), file('big.ts', 'x'.repeat(11))]));
    expect(res.status).toBe(413);
    expect((await errorOf(res)).details).toEqual({ limit: 10, path: 'big.ts' });
    // 4 characters, 12 bytes.
    const wide = await post(app, body([file('w.ts', '€€€€')]));
    expect(wide.status).toBe(413);
  });

  test.each([
    ['a very long path', 'p'.repeat(100_000)],
    ['a path with ..', '../secret/marker-path.ts'],
    ['an absolute path', '/etc/marker-path.ts'],
    ['a path one character over 260', 'a'.repeat(261)],
  ])('an oversized file with %s gets 413 without repeating the path', async (_name, path) => {
    const app = appWithRoute({ limits: { ...small, maxBodyBytes: 1_000_000 } });
    const res = await post(app, body([file(path, 'x'.repeat(11))]));
    expect(res.status).toBe(413);
    const text = await res.text();
    expect(text.length).toBeLessThan(500);
    expect(text).not.toContain(path.slice(0, 20));
    expect((JSON.parse(text) as ApiError).error.details).toEqual({ limit: 10 });
  });

  test('an oversized file with the longest valid path names it', async () => {
    const app = appWithRoute({ limits: { ...small, maxBodyBytes: 10_000 } });
    const path = `${'d'.repeat(256)}.ts`.slice(0, 260);
    const res = await post(app, body([file(path, 'x'.repeat(11))]));
    expect((await errorOf(res)).details).toEqual({ limit: 10, path });
  });

  test('uses the documented limits by default', async () => {
    const app = appWithRoute();
    const res = await post(app, body([file('a.ts', 'x'.repeat(512 * 1024 + 1))]));
    expect(res.status).toBe(413);
    expect((await errorOf(res)).details).toEqual({ limit: 512 * 1024, path: 'a.ts' });
    const ok = await post(app, body([file('a.ts', 'x'.repeat(512 * 1024))]));
    expect(ok.status).toBe(200);
  });

  test('the documented body limit is 5 MB: exactly that passes, one byte more gets 413', async () => {
    const app = appWithRoute();
    const limit = 5 * 1024 * 1024;
    const atLimit = validBody + ' '.repeat(limit - validBody.length);
    expect(new TextEncoder().encode(atLimit).length).toBe(limit);
    expect((await post(app, atLimit)).status).toBe(200);
    const res = await post(app, atLimit + ' ');
    expect(res.status).toBe(413);
    const error = await errorOf(res);
    expect(error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(error.details).toEqual({ limit });
  });

  test('the documented file count is 300: 300 pass, 301 get 413', async () => {
    const app = appWithRoute();
    const files = (n: number) => Array.from({ length: n }, (_, i) => file(`f${i}.ts`, 'x'));
    expect((await post(app, body(files(300)))).status).toBe(200);
    const res = await post(app, body(files(301)));
    expect(res.status).toBe(413);
    const error = await errorOf(res);
    expect(error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(error.details).toEqual({ limit: 300 });
  });
});

describe('/api rate limit', () => {
  function clocked() {
    let time = 10 * 60_000 + 5_000; // 5 s into a window
    const app = appWithRoute({ now: () => time });
    return { app, advance: (ms: number) => (time += ms) };
  }
  const as = (ip: string) => ({ ...JSON_HEADERS, 'X-Forwarded-For': ip });

  test('the 60th request in a minute passes and the 61st gets 429 with Retry-After', async () => {
    const { app } = clocked();
    for (let i = 0; i < 60; i++) {
      expect((await post(app, validBody, as('1.1.1.1'))).status).toBe(200);
    }
    const res = await post(app, validBody, as('1.1.1.1'));
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('55');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const error = await errorOf(res);
    expect(error.code).toBe('RATE_LIMITED');
    expect(error.details).toEqual({ retryAfter: 55 });
  });

  test('counts failed requests too, and other clients are unaffected', async () => {
    const { app } = clocked();
    for (let i = 0; i < 60; i++) await post(app, 'nope', as('1.1.1.1'));
    expect((await post(app, validBody, as('1.1.1.1'))).status).toBe(429);
    expect((await post(app, validBody, as('2.2.2.2'))).status).toBe(200);
  });

  test('starts again in the next minute', async () => {
    const { app, advance } = clocked();
    for (let i = 0; i < 61; i++) await post(app, validBody, as('1.1.1.1'));
    expect((await post(app, validBody, as('1.1.1.1'))).status).toBe(429);
    advance(55_000);
    expect((await post(app, validBody, as('1.1.1.1'))).status).toBe(200);
  });

  test('an IPv6 client can’t dodge the limit by moving around its /64', async () => {
    const { app } = clocked();
    for (let i = 0; i < 60; i++) {
      expect((await post(app, validBody, as(`2001:db8:1:2::${(i + 1).toString(16)}`))).status).toBe(
        200,
      );
    }
    expect((await post(app, validBody, as('2001:db8:1:2:ffff::1'))).status).toBe(429);
    expect((await post(app, validBody, as('2001:db8:1:3::1'))).status).toBe(200);
  });

  test('a client can’t dodge the limit by adding to X-Forwarded-For', async () => {
    const { app } = clocked();
    for (let i = 0; i < 60; i++) await post(app, validBody, as(`${i}.9.9.9, 3.3.3.3`));
    expect((await post(app, validBody, as('evil, 3.3.3.3'))).status).toBe(429);
  });

  test('applies to unknown routes as well', async () => {
    const { app } = clocked();
    for (let i = 0; i < 60; i++) await app.request('/api/x', { headers: as('1.1.1.1') });
    expect((await app.request('/api/x', { headers: as('1.1.1.1') })).status).toBe(429);
  });

  test('counts a request to exactly /api once: the 60th passes and the 61st gets 429', async () => {
    const { app } = clocked();
    for (let i = 0; i < 60; i++) {
      expect((await app.request('/api', { headers: as('1.1.1.1') })).status).toBe(404);
    }
    expect((await app.request('/api', { headers: as('1.1.1.1') })).status).toBe(429);
  });
});

describe('GET /api/debug-sentry', () => {
  function debugApp(environment: string) {
    const errors: unknown[] = [];
    const app = createApp({
      release: { ...dev, environment },
      onError: (error) => errors.push(error),
    });
    return { app, errors };
  }

  test.each(['staging', 'development'])(
    'throws the marker error through onError in %s, and answers 500 INTERNAL_ERROR',
    async (environment) => {
      const { app, errors } = debugApp(environment);
      const res = await app.request('/api/debug-sentry', { headers: JSON_HEADERS });
      expect(res.status).toBe(500);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(((await res.json()) as ApiError).error.code).toBe('INTERNAL_ERROR');
      expect(errors).toEqual([new Error(DEBUG_SENTRY_MESSAGE)]);
    },
  );

  test('is not mounted in production', async () => {
    const { app, errors } = debugApp('production');
    const res = await app.request('/api/debug-sentry', { headers: JSON_HEADERS });
    expect(res.status).toBe(404);
    expect(((await res.json()) as ApiError).error.code).toBe('NOT_FOUND');
    expect(errors).toEqual([]);
  });

  test('is behind the same checks as the rest of /api', async () => {
    const { app, errors } = debugApp('staging');
    const res = await app.request('/api/debug-sentry');
    expect(res.status).toBe(409);
    expect(errors).toEqual([]);
  });
});
