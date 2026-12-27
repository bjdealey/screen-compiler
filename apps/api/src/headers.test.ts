import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { CONTRACT_HEADER, CONTRACT_VERSION } from '@screen-compiler/shared';
import { createApp } from './app.ts';
import { ASSET_CACHE_CONTROL, PREVIEW_CSP, editorCsp, sentryIngestOrigin } from './headers.ts';

const DSN = 'https://publickey@o123.ingest.sentry.io/456';
const ORIGIN = 'https://o123.ingest.sentry.io';

function webDist(): string {
  const dir = mkdtempSync(join(tmpdir(), 'headers-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<html>editor</html>');
  writeFileSync(join(dir, 'preview.html'), '<html>preview</html>');
  writeFileSync(join(dir, 'assets', 'app.js'), 'export {};');
  writeFileSync(join(dir, 'assets', 'app.js.map'), '{"version":3,"sources":["src/secret.ts"]}');
  return dir;
}

function appWith(sentryDsn: string | undefined = DSN) {
  return createApp({
    release: { sha: 'x', version: '0.0.0', environment: 'test' },
    webDist: webDist(),
    sentryDsn,
  });
}

// The policies exactly as written in spec/interfaces.md section 8, as literals, so weakening
// either one in headers.ts fails here. The editor one has ORIGIN in place of <Sentry ingest origin>.
const SPEC_EDITOR_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; connect-src 'self' https://o123.ingest.sentry.io; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const SPEC_PREVIEW_CSP =
  "sandbox allow-scripts; default-src 'none'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; frame-ancestors 'self'";

const csp = (res: Response) => res.headers.get('content-security-policy') ?? '';

describe('the editor pages', () => {
  test.each(['/', '/index.html', '/some/editor/route'])('%s sends the editor CSP', async (path) => {
    const res = await appWith().request(path);
    expect(res.status).toBe(200);
    expect(csp(res)).toBe(SPEC_EDITOR_CSP);
    expect(editorCsp(ORIGIN)).toBe(SPEC_EDITOR_CSP);
    expect(csp(res)).not.toContain('unsafe-eval');
    expect(csp(res)).toContain(`connect-src 'self' ${ORIGIN};`);
    expect(csp(res)).toContain("frame-ancestors 'none'");
  });

  test('the editor may connect to the ingest origin of the committed DSN', async () => {
    const app = createApp({
      release: { sha: 'x', version: '0.0.0', environment: 'test' },
      webDist: webDist(),
    });
    const res = await app.request('/');
    expect(csp(res)).toContain("connect-src 'self' https://o4512609869627392.ingest.de.sentry.io;");
  });

  test('connect-src is just self while there is no DSN', async () => {
    const res = await appWith('').request('/');
    expect(csp(res)).toContain("connect-src 'self';");
  });
});

describe('/preview.html', () => {
  test('sends the sandboxed preview CSP', async () => {
    const res = await appWith().request('/preview.html');
    expect(res.status).toBe(200);
    expect(csp(res)).toBe(SPEC_PREVIEW_CSP);
    expect(PREVIEW_CSP).toBe(SPEC_PREVIEW_CSP);
    expect(csp(res).startsWith('sandbox allow-scripts')).toBe(true);
    expect(csp(res)).toContain("'unsafe-eval'");
    expect(csp(res)).toContain("connect-src 'none'");
    expect(csp(res)).not.toContain(ORIGIN);
  });
});

describe('CORS', () => {
  test('/assets/* allow any origin', async () => {
    const res = await appWith().request('/assets/app.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  test('pages and /api/* send no CORS headers', async () => {
    const app = appWith();
    const page = await app.request('/');
    expect(page.headers.get('access-control-allow-origin')).toBeNull();
    for (const path of ['/api/nope', '/api']) {
      const res = await app.request(path, {
        headers: { [CONTRACT_HEADER]: String(CONTRACT_VERSION), Origin: 'https://evil.test' },
      });
      expect(res.headers.get('access-control-allow-origin'), path).toBeNull();
      expect(res.headers.get('access-control-allow-credentials'), path).toBeNull();
      expect(res.headers.get('content-security-policy'), path).toBeNull();
    }
  });
});

describe('caching', () => {
  test('a file in /assets/ may be kept for a year: Vite names it by its content hash', async () => {
    const res = await appWith().request('/assets/app.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(ASSET_CACHE_CONTROL).toBe('public, max-age=31536000, immutable');
  });

  test('the pages are not kept: they name the current assets', async () => {
    const app = appWith();
    for (const path of ['/', '/index.html', '/preview.html', '/some/editor/route']) {
      const res = await app.request(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get('cache-control'), path).toBeNull();
    }
  });

  test('a missing /assets/ file is not kept: the editor page answers it', async () => {
    const res = await appWith().request('/assets/missing-abc123.js');
    expect(res.headers.get('cache-control')).toBeNull();
    expect(await res.text()).toBe('<html>editor</html>');
  });
});

describe('source maps', () => {
  // Sentry gets them at release time and the build leaves no sourceMappingURL, so nothing needs them.
  test('a .map file is never served, even when the build left it in /assets/', async () => {
    const res = await appWith().request('/assets/app.js.map');
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('sources');
    expect(res.headers.get('cache-control')).toBeNull();
  });

  test('a missing .map file is a 404 too, not the editor page', async () => {
    const res = await appWith().request('/assets/missing-abc123.js.map');
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('editor');
  });

  test('the file the map is for is still served', async () => {
    const res = await appWith().request('/assets/app.js');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('export {};');
  });
});

describe('every response', () => {
  test.each(['/', '/preview.html', '/assets/app.js', '/healthz', '/api/nope', '/api'])(
    '%s sends nosniff, no-referrer and HSTS',
    async (path) => {
      const res = await appWith().request(path);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      // A year, as section 8 says, and nothing that would reach a custom domain's other hosts.
      expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000');
    },
  );

  test('404s and errors send them too', async () => {
    const app = createApp({
      release: { sha: 'x', version: '0.0.0', environment: 'test' },
      sentryDsn: DSN,
    });
    const res = await app.request('/missing');
    expect(res.status).toBe(404);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000');
  });
});

describe('sentryIngestOrigin', () => {
  test('is the origin of the DSN', () => {
    expect(sentryIngestOrigin(DSN)).toBe(ORIGIN);
  });

  test.each([undefined, '', 'not a url', 'javascript:alert(1)'])('is empty for %s', (dsn) => {
    expect(sentryIngestOrigin(dsn)).toBe('');
  });
});
