import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportError } from '../sentry.ts';
import { createRegistryLoader, REGISTRY_FAILURE, type CossRegistry } from './registry.ts';

vi.mock('../sentry.ts', () => ({ reportError: vi.fn() }));

const registry = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, 'registry.json'), 'utf8'),
) as CossRegistry;

describe('the copy of coss', () => {
  it('is from the commit ADR-0009 pins, with the licence beside it', () => {
    const adr = path.resolve(import.meta.dirname, '../../../../docs/adr/0009-coss-ui.md');
    expect(registry.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(fs.readFileSync(adr, 'utf8')).toContain(registry.commit);
    const licence = fs.readFileSync(path.join(import.meta.dirname, 'LICENSE'), 'utf8');
    expect(licence).toContain('MIT License');
    expect(licence).toContain('coss.com');
  });

  it('has the ui, lib and hooks files, importing each other the way coss’s site writes it', () => {
    const keys = Object.keys(registry.files);
    expect(keys.filter((key) => key.startsWith('ui/')).length).toBeGreaterThan(50);
    expect(keys).toEqual(expect.arrayContaining(['lib/utils.ts', 'hooks/use-media-query.ts']));
    for (const [key, { content, imports }] of Object.entries(registry.files)) {
      expect(content, key).not.toContain('@/registry/');
      expect(keys, key).toEqual(expect.arrayContaining(imports));
    }
  });

  it('has a theme with no source or font line that only works on coss’s site', () => {
    expect(registry.theme).toMatch(/^@import "tailwindcss";/);
    expect(registry.theme).toContain('--color-destructive-foreground');
    expect(registry.theme).toContain('.dark {');
    expect(registry.theme).not.toMatch(/@source|--font-sans: var\(--font-sans\)|rehype/);
  });
});

describe('createRegistryLoader', () => {
  afterEach(() => {
    vi.mocked(reportError).mockClear();
  });

  const answer =
    (body: string, status = 200) =>
    () =>
      Promise.resolve(new Response(body, { status }));
  const small = JSON.stringify({ commit: 'c', theme: '', files: {} });

  it('fetches the copy once', async () => {
    const fetcher = vi.fn(answer(small));
    const load = createRegistryLoader(fetcher, '/r.json');
    expect(await load()).toEqual({ ok: true, registry: JSON.parse(small) as unknown });
    await load();
    expect(fetcher.mock.calls).toEqual([['/r.json']]);
  });

  it('tries again after a failure', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(answer('busy', 503))
      .mockImplementationOnce(answer(small));
    const load = createRegistryLoader(fetcher, '/r.json');
    expect(await load()).toEqual({ ok: false, reason: 'failed' });
    expect(await load()).toEqual({ ok: false, reason: 'failed' });
    expect(await load()).toMatchObject({ ok: true });
  });

  it.each([
    ['the editor’s page', '<!doctype html>', 200],
    ['other JSON', '{"a":1}', 200],
    ['not found', 'no', 404],
  ])('says the tab is outdated when the server answers with %s', async (_name, body, status) => {
    const load = createRegistryLoader(answer(body, status), '/r.json');
    expect(await load()).toEqual({ ok: false, reason: 'outdated' });
  });

  it('reports a download that fails, with a fixed message and the cause', async () => {
    const offline = new Error('offline');
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(offline)
      .mockImplementationOnce(answer('secret body', 503))
      .mockImplementationOnce(answer('slow down', 429));
    const load = createRegistryLoader(fetcher, '/r.json');
    await load();
    await load();
    await load();

    expect(REGISTRY_FAILURE).toBe('The coss registry could not be downloaded.');
    expect(vi.mocked(reportError).mock.calls).toEqual([
      [REGISTRY_FAILURE, offline],
      [REGISTRY_FAILURE, undefined],
      [REGISTRY_FAILURE, undefined],
    ]);
  });

  it('reports nothing for an outdated tab or a copy that arrives', async () => {
    await createRegistryLoader(answer('<!doctype html>'), '/r.json')();
    await createRegistryLoader(answer('no', 404), '/r.json')();
    await createRegistryLoader(answer(small), '/r.json')();

    expect(reportError).not.toHaveBeenCalled();
  });
});
