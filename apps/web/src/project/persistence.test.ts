import { describe, expect, test, vi } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  serializeProject,
  type Project,
} from '@screen-compiler/shared';
import { createPersistence } from './persistence.ts';
import { manualLock, memoryStore } from './persistenceFakes.ts';
import { PROJECT_KEY, SAVE_FAILED_MESSAGE } from './storage.ts';

const project = (name = 'Demo'): Project => ({
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  name,
  settings: defaultSettings(),
  files: [],
  screens: [],
});

describe('createPersistence', () => {
  test('opens the store on first use, not before', async () => {
    const memory = memoryStore({ [PROJECT_KEY]: serializeProject(project('Kept')) });
    const open = vi.fn(async () => memory.store);
    const { persistence } = {
      persistence: createPersistence({ store: open, lock: manualLock().lock, release: 'r' }),
    };
    expect(open).not.toHaveBeenCalled();
    expect(await persistence.storage.load()).toEqual({ status: 'ok', project: project('Kept') });
    expect(open).toHaveBeenCalledTimes(1);
  });

  test('a store that fails to open is unavailable, and is tried again next time', async () => {
    const memory = memoryStore();
    let failing = true;
    const open = vi.fn(async () => {
      if (failing) throw new Error('blocked');
      return memory.store;
    });
    const persistence = createPersistence({ store: open, lock: manualLock().lock, release: 'r' });
    expect(await persistence.storage.load()).toEqual({ status: 'unavailable', message: 'blocked' });
    failing = false;
    expect(await persistence.storage.load()).toEqual({ status: 'empty' });
    expect(open).toHaveBeenCalledTimes(2);
  });

  test('only a tab holding the lock writes', async () => {
    const memory = memoryStore();
    const tab = manualLock('read-only');
    const persistence = createPersistence({
      store: memory.store,
      lock: tab.lock,
      release: 'r',
      persist: async () => true,
    });
    await persistence.storage.load();
    persistence.storage.save(project('Stale'));
    await persistence.storage.flush();
    expect(memory.writes).toEqual([]);

    tab.set('editing');
    await persistence.storage.load();
    persistence.storage.save(project('Mine'));
    await persistence.storage.flush();
    expect(memory.writes.map((w) => w.value)).toEqual([serializeProject(project('Mine'))]);
  });

  test('tells listeners when the save warning appears and clears', async () => {
    const memory = memoryStore();
    const persistence = createPersistence({
      store: memory.store,
      lock: manualLock().lock,
      release: 'r',
      persist: async () => true,
    });
    const messages: (string | null)[] = [];
    const stop = persistence.subscribeWarning((message) => messages.push(message));
    await persistence.storage.load();
    memory.state.failWrites = true;
    persistence.storage.save(project('One'));
    await persistence.storage.flush();
    memory.state.failWrites = false;
    await persistence.storage.flush();
    stop();
    persistence.storage.save(project('Two'));
    await persistence.storage.flush();
    expect(messages).toEqual([SAVE_FAILED_MESSAGE, null]);
  });
});
