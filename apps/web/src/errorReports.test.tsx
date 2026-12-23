// @vitest-environment jsdom
import * as Sentry from '@sentry/react';
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  type Project,
} from '@screen-compiler/shared';
import { EditorStoreProvider } from './editor/EditorContext.tsx';
import { ExportDialog } from './editor/ExportDialog.tsx';
import { ProjectMenu } from './editor/ProjectMenu.tsx';
import { UploadDialog } from './editor/UploadDialog.tsx';
import { useAnalysis } from './editor/useAnalysis.ts';
import type { Persistence } from './project/persistence.ts';
import { openProjectFile } from './project/projectFileActions.ts';
import {
  createAnalysisCache,
  createMetaStorage,
  createProjectStorage,
  type KeyValueStore,
} from './project/storage.ts';
import { createEditorStore } from './project/store.ts';
import { holdEditingLock } from './project/tabLock.ts';
import { prepareUpload } from './project/uploads.ts';
import { captureSentry } from './sentryFakes.ts';

/** Stands for a file's contents: it is in the project and in every error that is thrown. */
const MARKER = 'UPLOADED-MARKER-4821';
const failure = () => new Error(`could not handle ${MARKER}`);

const project = (): Project => ({
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  name: 'Test',
  settings: defaultSettings(),
  files: [{ kind: 'source', path: 'src/A.tsx', content: `export const A = '${MARKER}';` }],
  screens: [],
});

let sentry: ReturnType<typeof captureSentry>;

beforeEach(() => {
  sentry = captureSentry();
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Sentry.close();
});

/** Waits for exactly these reports, and checks that nothing sent holds a file's contents. */
async function expectReports(...messages: string[]) {
  await waitFor(async () => expect(await sentry.reports()).toEqual(messages));
  expect(sentry.wire()).not.toContain(MARKER);
}

const brokenStore: KeyValueStore = {
  get: () => Promise.reject(failure()),
  set: () => Promise.reject(failure()),
};

function inEditor(ui: React.ReactNode, store = createEditorStore(project())) {
  render(<EditorStoreProvider store={store}>{ui}</EditorStoreProvider>);
  return store;
}

describe('analysis', () => {
  const ok = async () => ({ status: 'error' as const, message: 'not analysed' });

  test('reports an analysis that fails unexpectedly', async () => {
    const store = createEditorStore(project());
    const run = () => Promise.reject(failure());
    renderHook(() => useAnalysis(store, run));
    await expectReports('The analysis failed unexpectedly.');
  });

  test('reports a cache key that can’t be made, and still analyses', async () => {
    vi.spyOn(crypto.subtle, 'digest').mockRejectedValue(failure());
    const store = createEditorStore(project());
    const run = vi.fn(ok);
    const persistence = { release: 'abc', analysisCache: {} } as unknown as Persistence;
    renderHook(() => useAnalysis(store, run, persistence));
    await expectReports('The analysis cache key could not be made.');
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('project files', () => {
  test('reports a chosen file that can’t be read', async () => {
    const file = { size: 10, text: () => Promise.reject(failure()) } as unknown as Blob;
    expect(await openProjectFile(file)).toMatchObject({ ok: false });
    await expectReports('A chosen project file could not be read.');
  });

  test('reports a project that can’t be downloaded', async () => {
    const saveFile = () => {
      throw failure();
    };
    inEditor(<ProjectMenu saveFile={saveFile} />);
    fireEvent.click(screen.getByRole('button', { name: 'Project' }));
    fireEvent.click(screen.getByRole('button', { name: 'Download project' }));
    await expectReports('The project could not be downloaded.');
  });
});

describe('export', () => {
  const writeText = vi.fn<(text: string) => Promise<void>>();

  async function openExport() {
    const reply = {
      path: 'src/screens/Home.tsx',
      componentName: 'Home',
      code: `export const Home = '${MARKER}';\n`,
      diagnostics: [],
    };
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(reply)));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const store = createEditorStore(project());
    store.createScreen('Home');
    inEditor(<ExportDialog onClose={() => undefined} />, store);
    await screen.findByRole('region', { name: 'Exported code' });
  }

  test('reports a file that can’t be downloaded', async () => {
    await openExport();
    URL.createObjectURL = () => {
      throw failure();
    };
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    await expectReports('The exported file could not be downloaded.');
  });

  test('reports a copy that fails unexpectedly', async () => {
    await openExport();
    writeText.mockRejectedValueOnce(failure());
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await expectReports('The exported code could not be copied.');
  });

  test('doesn’t report a clipboard the browser refuses to allow', async () => {
    await openExport();
    writeText.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await screen.findByRole('alert');
    await expectReports();
  });
});

describe('uploads', () => {
  test('reports an upload that fails unexpectedly', async () => {
    const store = createEditorStore(project());
    vi.spyOn(store, 'putFiles').mockImplementation(() => {
      throw failure();
    });
    inEditor(<UploadDialog onClose={() => undefined} />, store);
    fireEvent.change(screen.getByLabelText('Upload files'), {
      target: { files: [new File([`export const B = '${MARKER}';`], 'B.tsx')] },
    });
    await expectReports('An upload failed unexpectedly.');
  });

  test('reports a chosen file that can’t be read', async () => {
    const result = await prepareUpload(
      [{ name: 'B.tsx', readBytes: () => Promise.reject(failure()) }],
      'src',
    );
    expect(result.refused).toEqual(["src/B.tsx couldn't be read."]);
    await expectReports('A file chosen for upload could not be read.');
  });
});

describe('storage', () => {
  /** A storage over `store` whose writes happen only on flush. */
  function storageOver(store: KeyValueStore, persist: () => Promise<unknown> = async () => true) {
    return createProjectStorage({ store, persist, setTimer: () => 1, clearTimer: () => {} });
  }
  const empty = { get: async () => undefined, set: async () => {} };

  test('reports a failing autosave once, and again only after a save has worked', async () => {
    let fail = true;
    const storage = storageOver({
      get: async () => undefined,
      set: () => (fail ? Promise.reject(failure()) : Promise.resolve()),
    });
    await storage.load();
    storage.save(project());
    await storage.flush();
    await storage.flush();
    await expectReports('The project could not be saved in this browser.');

    fail = false;
    await storage.flush();
    fail = true;
    storage.save(project());
    await storage.flush();
    await expectReports(
      'The project could not be saved in this browser.',
      'The project could not be saved in this browser.',
    );
  });

  test('reports a saved project that can’t be read from storage', async () => {
    expect((await storageOver(brokenStore).load()).status).toBe('unavailable');
    await expectReports('The saved project could not be read from storage.');
  });

  test('reports an unreadable record that can’t be turned into text', async () => {
    const storage = storageOver({ ...empty, get: async () => ({ size: 1n, content: MARKER }) });
    expect((await storage.load()).status).toBe('unreadable');
    await expectReports('The unreadable saved project could not be turned into text.');
  });

  test.each([
    ['rejects', () => Promise.reject(failure())],
    [
      'throws',
      () => {
        throw failure();
      },
    ],
  ])('reports a persist() that %s', async (_how, persist) => {
    const storage = storageOver(empty, persist);
    await storage.load();
    storage.save(project());
    await storage.flush();
    await expectReports('The browser failed when asked to keep the stored data.');
  });

  test('reports a last-downloaded time that can’t be read', async () => {
    expect(await createMetaStorage(brokenStore).readLastDownloadedAt()).toBeNull();
    await expectReports('The last-downloaded time could not be read.');
  });

  test('reports a last-downloaded time that can’t be saved', async () => {
    expect(await createMetaStorage(brokenStore).writeLastDownloadedAt(null)).toBe(false);
    await expectReports('The last-downloaded time could not be saved.');
  });

  test('reports a cached analysis that can’t be read', async () => {
    expect(await createAnalysisCache(brokenStore).read('key')).toBeNull();
    await expectReports('The cached analysis could not be read.');
  });

  test('reports an analysis that can’t be cached', async () => {
    const response = { components: [], diagnostics: [MARKER] } as never;
    await createAnalysisCache(brokenStore).write('key', response);
    await expectReports('The analysis could not be cached.');
  });
});

describe('editing lock', () => {
  test('reports a lock the browser refuses', async () => {
    const lock = holdEditingLock({ request: () => Promise.reject(failure()) });
    await expectReports('The browser refused the editing lock.');
    expect(lock.getState().mode).toBe('editing');
    lock.release();
  });
});
