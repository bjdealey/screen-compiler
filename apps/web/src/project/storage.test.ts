import { describe, expect, test, vi } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  serializeProject,
  type AnalyzeResponse,
  type Project,
} from '@screen-compiler/shared';
import {
  ANALYSIS_KEY,
  META_KEY,
  PROJECT_KEY,
  SAVE_FAILED_MESSAGE,
  SAVE_INTERVAL_MS,
  analysisKey,
  createAnalysisCache,
  createMetaStorage,
  createProjectStorage,
  projectFileName,
  type KeyValueStore,
} from './storage.ts';

const project = (name = 'Demo'): Project => ({
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  name,
  settings: defaultSettings(),
  files: [],
  screens: [],
});

/** An in-memory store that can be told to fail, and keeps a log of its writes. */
function fakeStore(initial: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>(Object.entries(initial));
  const writes: { key: string; value: unknown }[] = [];
  const state = { failWrites: false, failReads: false };
  const store: KeyValueStore = {
    async get(key) {
      if (state.failReads) throw new Error('read refused');
      return data.get(key);
    },
    async set(key, value) {
      if (state.failWrites) throw new Error('quota exceeded');
      data.set(key, value);
      writes.push({ key, value });
    },
  };
  return { store, data, writes, state };
}

/** Timers that only fire when the test says so. */
function fakeTimers() {
  const timers = new Map<number, { callback: () => void; ms: number }>();
  let next = 1;
  const calls = { set: 0, clear: 0 };
  return {
    setTimer: (callback: () => void, ms: number) => {
      calls.set += 1;
      timers.set(next, { callback, ms });
      return next++;
    },
    clearTimer: (id: unknown) => {
      calls.clear += 1;
      timers.delete(id as number);
    },
    calls,
    get count() {
      return timers.size;
    },
    delays: () => [...timers.values()].map((t) => t.ms),
    fire() {
      const due = [...timers.entries()];
      timers.clear();
      for (const [, t] of due) t.callback();
    },
  };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function setup(initial: Record<string, unknown> = {}, extra: { canWrite?: () => boolean } = {}) {
  const fake = fakeStore(initial);
  const timers = fakeTimers();
  const warnings: (string | null)[] = [];
  const persist = vi.fn(async () => true);
  const storage = createProjectStorage({
    store: fake.store,
    persist,
    onWarning: (message) => warnings.push(message),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    ...extra,
  });
  return { ...fake, timers, warnings, persist, storage };
}

/** A storage that has already loaded an empty store, as the editor has before the first change. */
async function loaded(extra: { canWrite?: () => boolean } = {}) {
  const t = setup({}, extra);
  expect(await t.storage.load()).toEqual({ status: 'empty' });
  return t;
}

describe('saving', () => {
  test('writes the latest project once, 500 ms after the first change', async () => {
    const t = await loaded();
    t.storage.save(project('One'));
    t.storage.save(project('Two'));
    t.storage.save(project('Three'));
    expect(t.timers.delays()).toEqual([SAVE_INTERVAL_MS]);
    expect(t.writes).toEqual([]);

    t.timers.fire();
    await settle();
    expect(t.writes).toEqual([{ key: PROJECT_KEY, value: serializeProject(project('Three')) }]);
  });

  test('the timer is started once and never restarted by later changes', async () => {
    const t = await loaded();
    t.storage.save(project('One'));
    t.storage.save(project('Two'));
    t.storage.save(project('Three'));
    // A restarted timer (a trailing debounce) would clear and set again on every change, and
    // continuous editing would never reach a save.
    expect(t.timers.calls).toEqual({ set: 1, clear: 0 });
    expect(t.timers.count).toBe(1);
  });

  test('a steady stream of changes is still saved every 500 ms, not postponed', async () => {
    const t = await loaded();
    t.storage.save(project('One'));
    t.timers.fire();
    await settle();
    t.storage.save(project('Two'));
    expect(t.timers.count).toBe(1);
    t.timers.fire();
    await settle();
    expect(t.writes.map((w) => w.value)).toEqual([
      serializeProject(project('One')),
      serializeProject(project('Two')),
    ]);
  });

  test('a change during a write is written after it, not at the same time', async () => {
    const t = await loaded();
    let release = () => {};
    const original = t.store.set;
    let first = true;
    t.store.set = async (key, value) => {
      if (first) {
        first = false;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      await original(key, value);
    };
    t.storage.save(project('One'));
    t.timers.fire();
    await settle();
    t.storage.save(project('Two'));
    expect(t.timers.count).toBe(0);
    release();
    await settle();
    expect(t.timers.delays()).toEqual([SAVE_INTERVAL_MS]);
    t.timers.fire();
    await settle();
    expect(t.writes.map((w) => w.value)).toEqual([
      serializeProject(project('One')),
      serializeProject(project('Two')),
    ]);
  });

  test('asks the browser to keep the data on the first save only', async () => {
    const t = await loaded();
    t.storage.save(project('One'));
    t.timers.fire();
    await settle();
    t.storage.save(project('Two'));
    t.timers.fire();
    await settle();
    expect(t.persist).toHaveBeenCalledTimes(1);
  });

  test('a refused or failing persist() changes nothing', async () => {
    const fake = fakeStore();
    const timers = fakeTimers();
    const storage = createProjectStorage({
      store: fake.store,
      persist: () => Promise.reject(new Error('no')),
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
    });
    await storage.load();
    storage.save(project());
    timers.fire();
    await settle();
    expect(fake.writes).toHaveLength(1);
    expect(storage.getWarning()).toBeNull();
  });

  test('a failed write warns, keeps warning, and the next change tries again', async () => {
    const t = await loaded();
    t.state.failWrites = true;
    t.storage.save(project('One'));
    t.timers.fire();
    await settle();
    expect(t.storage.getWarning()).toBe(SAVE_FAILED_MESSAGE);
    expect(t.warnings).toEqual([SAVE_FAILED_MESSAGE]);
    // It does not retry on its own.
    expect(t.timers.count).toBe(0);

    t.storage.save(project('Two'));
    t.timers.fire();
    await settle();
    expect(t.storage.getWarning()).toBe(SAVE_FAILED_MESSAGE);
    expect(t.warnings).toEqual([SAVE_FAILED_MESSAGE]);

    t.state.failWrites = false;
    t.storage.save(project('Three'));
    t.timers.fire();
    await settle();
    expect(t.storage.getWarning()).toBeNull();
    expect(t.warnings).toEqual([SAVE_FAILED_MESSAGE, null]);
    expect(t.writes.map((w) => w.value)).toEqual([serializeProject(project('Three'))]);
  });

  test('flush writes a waiting change at once and cancels the timer', async () => {
    const t = await loaded();
    t.storage.save(project('One'));
    await t.storage.flush();
    expect(t.writes).toHaveLength(1);
    expect(t.timers.count).toBe(0);
  });

  test('flush after a failed write tries again with the kept project', async () => {
    const t = await loaded();
    t.state.failWrites = true;
    t.storage.save(project('One'));
    t.timers.fire();
    await settle();
    t.state.failWrites = false;
    await t.storage.flush();
    expect(t.writes.map((w) => w.value)).toEqual([serializeProject(project('One'))]);
    expect(t.storage.getWarning()).toBeNull();
  });

  test('a read-only tab never writes', async () => {
    let allowed = false;
    const t = await loaded({ canWrite: () => allowed });
    t.storage.save(project('Stale'));
    t.timers.fire();
    await settle();
    expect(t.writes).toEqual([]);
    expect(t.timers.count).toBe(0);

    // It takes over: it has to read what the other tab left before it writes.
    allowed = true;
    await t.storage.load();
    t.storage.save(project('Fresh'));
    t.timers.fire();
    await settle();
    expect(t.writes.map((w) => w.value)).toEqual([serializeProject(project('Fresh'))]);
  });
});

describe('loading', () => {
  test('is empty when nothing is saved', async () => {
    const t = setup();
    expect(await t.storage.load()).toEqual({ status: 'empty' });
    t.storage.save(project());
    t.timers.fire();
    await settle();
    expect(t.writes).toHaveLength(1);
  });

  test('reads back what was saved', async () => {
    const t = await loaded();
    t.storage.save(project('Round trip'));
    await t.storage.flush();
    const again = createProjectStorage({ store: t.store });
    expect(await again.load()).toEqual({ status: 'ok', project: project('Round trip') });
  });

  test.each([
    ['text that is not JSON', 'not json at all', 'NOT_JSON'],
    ['JSON that is not a project', '{"hello":1}', 'NOT_A_PROJECT'],
    [
      'a newer version',
      JSON.stringify({ format: PROJECT_FORMAT, version: PROJECT_VERSION + 1 }),
      'NEWER_VERSION',
    ],
    ['an invalid project', JSON.stringify({ format: PROJECT_FORMAT, version: 1 }), 'INVALID'],
  ])(
    'keeps %s untouched, offers it, and writes nothing until the owner confirms',
    async (_n, text, reason) => {
      const t = setup({ [PROJECT_KEY]: text });
      const result = await t.storage.load();
      expect(result).toMatchObject({ status: 'unreadable', reason, text });
      if (result.status !== 'unreadable') return;
      expect(result.message.length).toBeGreaterThan(0);
      expect(result.fileName).toMatch(/\.json$/);

      t.storage.save(project('New work'));
      t.timers.fire();
      await t.storage.flush();
      expect(t.writes).toEqual([]);
      expect(t.data.get(PROJECT_KEY)).toBe(text);

      await t.storage.startNew(project('Fresh start'));
      expect(t.data.get(PROJECT_KEY)).toBe(serializeProject(project('Fresh start')));

      t.storage.save(project('Later'));
      await t.storage.flush();
      expect(t.data.get(PROJECT_KEY)).toBe(serializeProject(project('Later')));
    },
  );

  test('a record that is not text is unreadable too, and offered as JSON', async () => {
    const t = setup({ [PROJECT_KEY]: { odd: true } });
    const result = await t.storage.load();
    expect(result).toMatchObject({ status: 'unreadable', reason: 'NOT_JSON' });
    if (result.status === 'unreadable') expect(JSON.parse(result.text)).toEqual({ odd: true });
    await t.storage.flush();
    expect(t.writes).toEqual([]);
  });

  test('a store that can’t be read warns and writes nothing', async () => {
    const t = setup({ [PROJECT_KEY]: serializeProject(project('Precious')) });
    t.state.failReads = true;
    const result = await t.storage.load();
    expect(result).toEqual({ status: 'unavailable', message: 'read refused' });
    expect(t.storage.getWarning()).not.toBeNull();
    t.storage.save(project('Overwrite?'));
    await t.storage.flush();
    expect(t.writes).toEqual([]);
  });
});

describe('the stored copy is only replaced after it has been read', () => {
  const unreadable = JSON.stringify({ format: PROJECT_FORMAT, version: 1 });

  test('save and flush before load write nothing over an unreadable record', async () => {
    const t = setup({ [PROJECT_KEY]: unreadable });
    t.storage.save(project('Seeded default'));
    t.timers.fire();
    await t.storage.flush();
    expect(t.writes).toEqual([]);

    expect(await t.storage.load()).toMatchObject({ status: 'unreadable', text: unreadable });
    t.storage.save(project('After load'));
    t.timers.fire();
    await t.storage.flush();
    expect(t.writes).toEqual([]);
    expect(t.data.get(PROJECT_KEY)).toBe(unreadable);
  });

  test('a change made before load is not written once load has returned either', async () => {
    const t = setup({ [PROJECT_KEY]: serializeProject(project('Precious')) });
    t.storage.save(project('Seeded default'));
    expect(t.timers.count).toBe(0);
    expect(await t.storage.load()).toMatchObject({ status: 'ok' });
    t.timers.fire();
    await t.storage.flush();
    expect(t.writes).toEqual([]);
  });

  test('a store that was not read stays held until the owner starts a new project', async () => {
    const t = setup({ [PROJECT_KEY]: serializeProject(project('Precious')) });
    t.state.failReads = true;
    await t.storage.load();
    t.state.failReads = false;
    t.storage.save(project('Overwrite?'));
    await t.storage.flush();
    expect(t.writes).toEqual([]);
  });

  test('a tab that takes over writes nothing until it has loaded again', async () => {
    let allowed = false;
    const t = setup(
      { [PROJECT_KEY]: serializeProject(project('Written by the other tab')) },
      { canWrite: () => allowed },
    );
    expect(await t.storage.load()).toMatchObject({ status: 'ok' });
    t.storage.save(project('Stale'));
    await t.storage.flush();
    expect(t.writes).toEqual([]);

    allowed = true;
    t.storage.save(project('Stale again'));
    t.timers.fire();
    await t.storage.flush();
    expect(t.writes).toEqual([]);
    expect(t.data.get(PROJECT_KEY)).toBe(serializeProject(project('Written by the other tab')));

    // Once it has read what the other tab left, it saves as usual.
    expect(await t.storage.load()).toEqual({
      status: 'ok',
      project: project('Written by the other tab'),
    });
    t.storage.save(project('Mine now'));
    await t.storage.flush();
    expect(t.writes.map((w) => w.value)).toEqual([serializeProject(project('Mine now'))]);
  });

  test('a tab that was read-only when it loaded holds its first write after taking over', async () => {
    let allowed = false;
    const t = setup({}, { canWrite: () => allowed });
    await t.storage.load();
    allowed = true;
    // No save happened while read-only, so the switch was never seen by save itself.
    t.storage.save(project('Stale'));
    await t.storage.flush();
    expect(t.writes).toEqual([]);
  });

  test('a tab that could write when it loaded is not held', async () => {
    const t = await loaded({ canWrite: () => true });
    t.storage.save(project('Fine'));
    await t.storage.flush();
    expect(t.writes).toHaveLength(1);
  });
});

describe('analysis cache', () => {
  const input = {
    files: [
      { kind: 'source', path: 'src/B.tsx', content: 'b' },
      { kind: 'css', path: 'src/a.css', content: 'a' },
      { kind: 'asset', path: 'src/z.png', dataUrl: 'data:image/png;base64,AAAA' },
      { kind: 'asset', path: 'src/y.png', dataUrl: 'data:image/png;base64,BBBB' },
    ],
    settings: { aliases: [{ prefix: '@/', target: 'src/' }] },
  } as const;
  const asInput = (value: typeof input) => value as unknown as Parameters<typeof analysisKey>[1];
  const response: AnalyzeResponse = { components: [], modules: [], styles: [], diagnostics: [] };

  test('the key is a SHA-256 that ignores file order and asset data', async () => {
    const key = await analysisKey('abc', asInput(input));
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    const reordered = {
      files: [input.files[3], input.files[1], input.files[2], input.files[0]],
      settings: input.settings,
    };
    expect(
      await analysisKey('abc', reordered as unknown as Parameters<typeof analysisKey>[1]),
    ).toBe(key);
    const otherAsset = {
      ...input,
      files: [
        ...input.files.slice(0, 3),
        { kind: 'asset', path: 'src/y.png', dataUrl: 'data:image/png;base64,CCCC' },
      ],
    };
    expect(await analysisKey('abc', asInput(otherAsset as unknown as typeof input))).toBe(key);
  });

  test('the key changes with the release, a file, an asset path or an alias', async () => {
    const key = await analysisKey('abc', asInput(input));
    const variants = [
      await analysisKey('abd', asInput(input)),
      await analysisKey('abc', {
        ...input,
        files: [{ ...input.files[0], content: 'changed' }, ...input.files.slice(1)],
      } as unknown as Parameters<typeof analysisKey>[1]),
      await analysisKey('abc', {
        ...input,
        files: [...input.files, { kind: 'asset', path: 'src/new.png', dataUrl: 'data:,' }],
      } as unknown as Parameters<typeof analysisKey>[1]),
      await analysisKey('abc', {
        ...input,
        settings: { aliases: [{ prefix: '~/', target: 'src/' }] },
      } as unknown as Parameters<typeof analysisKey>[1]),
    ];
    for (const variant of variants) expect(variant).not.toBe(key);
    expect(new Set([key, ...variants]).size).toBe(5);
  });

  test('is reused only when the key matches and the response parses', async () => {
    const fake = fakeStore();
    const cache = createAnalysisCache(fake.store);
    expect(await cache.read('k1')).toBeNull();

    await cache.write('k1', response);
    expect(fake.data.get(ANALYSIS_KEY)).toEqual({ key: 'k1', response });
    expect(await cache.read('k1')).toEqual(response);
    expect(await cache.read('k2')).toBeNull();

    fake.data.set(ANALYSIS_KEY, { key: 'k1', response: { components: 'broken' } });
    expect(await cache.read('k1')).toBeNull();
    fake.data.set(ANALYSIS_KEY, 'junk');
    expect(await cache.read('k1')).toBeNull();
  });

  test('a store that fails is a cache miss, not an error', async () => {
    const fake = fakeStore();
    const cache = createAnalysisCache(fake.store);
    fake.state.failReads = true;
    fake.state.failWrites = true;
    expect(await cache.read('k')).toBeNull();
    await expect(cache.write('k', response)).resolves.toBeUndefined();
  });
});

describe('projectFileName', () => {
  test('is the slug of the name and .screens.json', () => {
    expect(projectFileName(project('My App!'))).toMatch(/\.screens\.json$/);
    expect(projectFileName(project('My App!'))).not.toContain(' ');
  });
});

describe('meta record', () => {
  const memory = (initial?: unknown, failing = false) => {
    const data = new Map<string, unknown>(initial === undefined ? [] : [[META_KEY, initial]]);
    const store: KeyValueStore = {
      get: async (key) => {
        if (failing) throw new Error('read refused');
        return data.get(key);
      },
      set: async (key, value) => {
        if (failing) throw new Error('quota');
        data.set(key, value);
      },
    };
    return { data, store };
  };

  test('is null before anything is recorded', async () => {
    expect(await createMetaStorage(memory().store).readLastDownloadedAt()).toBeNull();
  });

  test('writes and reads back the time, and clears it with null', async () => {
    const { data, store } = memory();
    const meta = createMetaStorage(store);
    expect(await meta.writeLastDownloadedAt('2026-01-02T03:04:05.000Z')).toBe(true);
    expect(data.get(META_KEY)).toEqual({ lastDownloadedAt: '2026-01-02T03:04:05.000Z' });
    expect(await meta.readLastDownloadedAt()).toBe('2026-01-02T03:04:05.000Z');
    await meta.writeLastDownloadedAt(null);
    expect(await meta.readLastDownloadedAt()).toBeNull();
  });

  test.each([['text'], [{ lastDownloadedAt: 5 }], [{ lastDownloadedAt: 'not a date' }]])(
    'reads %j as null',
    async (record) => {
      expect(await createMetaStorage(memory(record).store).readLastDownloadedAt()).toBeNull();
    },
  );

  test('a store that fails reads as null and reports a failed write', async () => {
    const meta = createMetaStorage(memory(undefined, true).store);
    expect(await meta.readLastDownloadedAt()).toBeNull();
    expect(await meta.writeLastDownloadedAt('2026-01-02T03:04:05.000Z')).toBe(false);
  });
});
