import { openDB } from 'idb';
import {
  analyzeResponseSchema,
  parseProjectFile,
  serializeProject,
  slugify,
  type AnalyzeResponse,
  type ParseFailure,
  type Project,
} from '@screen-compiler/shared';
import { buildAnalyzeRequest, type AnalyzeInput } from '../api/client.ts';
import { reportError } from '../sentry.ts';

export const DB_NAME = 'screen-compiler';
export const DB_VERSION = 1;
export const STORE_NAME = 'kv';
export const PROJECT_KEY = 'project';
export const ANALYSIS_KEY = 'analysis';
export const META_KEY = 'meta';
/** A change is saved within this many ms: writes are at most this often apart. */
export const SAVE_INTERVAL_MS = 500;

/** The small part of IndexedDB this uses. Tests pass an in-memory one. */
export interface KeyValueStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

/** The real store: database `screen-compiler` v1, object store `kv`. */
export async function openKeyValueStore(): Promise<KeyValueStore> {
  const db = await openDB(DB_NAME, DB_VERSION, {
    upgrade(database) {
      database.createObjectStore(STORE_NAME);
    },
  });
  return {
    get: (key) => db.get(STORE_NAME, key),
    async set(key, value) {
      await db.put(STORE_NAME, value, key);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The project

export type LoadResult =
  /** Nothing saved yet. */
  | { status: 'empty' }
  | { status: 'ok'; project: Project }
  /**
   * A record is there but can't be read as a project. It is left as it is, and nothing is saved
   * until `startNew`. `text` is what to offer as a download, called `fileName`.
   */
  | { status: 'unreadable'; reason: ParseFailure; message: string; text: string; fileName: string }
  /** IndexedDB couldn't be read at all. Nothing is saved until `startNew`, so a copy that is there isn't lost. */
  | { status: 'unavailable'; message: string };

export interface ProjectStorageOptions {
  store: KeyValueStore;
  /** Asks the browser to keep the data. Defaults to `navigator.storage.persist`. */
  persist?: () => Promise<unknown>;
  /** Tells the editor to show the warning (a message), or to clear it (null). */
  onWarning?: (message: string | null) => void;
  /** Whether this tab may write; a read-only tab never does. Defaults to always. */
  canWrite?: () => boolean;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export interface ProjectStorage {
  /**
   * Reads the saved project. Nothing is written until this has returned `ok` or `empty` (or
   * `startNew` has run), and again after the tab takes over editing from another one: `save` and
   * `flush` before then write nothing, so a record that couldn't be read is never replaced.
   */
  load: () => Promise<LoadResult>;
  /** Saves this project soon (see SAVE_INTERVAL_MS). Only the latest one is written. */
  save: (project: Project) => void;
  /** Writes any waiting change now, e.g. as the page closes. */
  flush: () => Promise<void>;
  /** The owner has confirmed: replaces an unreadable record with this project. */
  startNew: (project: Project) => Promise<void>;
  /** The current warning, or null. */
  getWarning: () => string | null;
}

export const SAVE_FAILED_MESSAGE =
  'The project could not be saved in this browser, so changes since the last save may be lost. ' +
  'Download the project file to keep a copy. Saving will be tried again on the next change.';
export const UNAVAILABLE_MESSAGE =
  'This browser’s storage could not be read, so changes are not being saved. ' +
  'Download the project file to keep a copy.';

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function recordText(record: unknown): string {
  if (typeof record === 'string') return record;
  try {
    return JSON.stringify(record, null, 2) ?? String(record);
  } catch (error) {
    reportError('The unreadable saved project could not be turned into text.', error);
    return String(record);
  }
}

function reportPersistError(error: unknown): void {
  reportError('The browser failed when asked to keep the stored data.', error);
}

export function createProjectStorage(options: ProjectStorageOptions): ProjectStorage {
  const { store } = options;
  const setTimer = options.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimer =
    options.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const canWrite = options.canWrite ?? (() => true);

  let warning: string | null = null;
  /**
   * Set while the stored record must not be overwritten: from the start until `load` has read
   * it, after a record that couldn't be read, and after this tab takes over from another one
   * (its copy is stale until it has loaded again).
   */
  let held = true;
  /** What `canWrite()` last said, to notice a read-only tab becoming the editing one. */
  let lastCanWrite: boolean | null = null;
  let pending: Project | null = null;
  let timer: unknown = null;
  let writing: Promise<void> | null = null;
  let askedToPersist = false;

  const setWarning = (next: string | null) => {
    if (next === warning) return;
    warning = next;
    options.onWarning?.(next);
  };

  /** A tab that was read-only and can now write holds its writes until it has loaded again. */
  const checkTakeover = () => {
    const now = canWrite();
    if (now && lastCanWrite === false) {
      held = true;
      pending = null;
    }
    lastCanWrite = now;
  };

  const askToPersist = () => {
    if (askedToPersist) return;
    askedToPersist = true;
    try {
      const persist =
        options.persist ??
        (typeof navigator !== 'undefined' && navigator.storage?.persist
          ? () => navigator.storage.persist()
          : undefined);
      // Whether the browser agrees changes nothing here: a refusal is ignored, and an error is
      // only reported.
      persist?.()?.catch(reportPersistError);
    } catch (error) {
      // A browser that throws synchronously is treated like one that says no.
      reportPersistError(error);
    }
  };

  /**
   * Writes what is pending. A change that arrives during the write waits for the next timer, so
   * writes are never closer than SAVE_INTERVAL_MS.
   */
  function startWriting(): Promise<void> {
    if (writing) return writing;
    const run = async (): Promise<boolean> => {
      checkTakeover();
      if (!pending || held) return true;
      if (!canWrite()) {
        // A read-only tab's copy is out of date: it must never replace the editing tab's.
        pending = null;
        return true;
      }
      const project = pending;
      pending = null;
      askToPersist();
      try {
        await store.set(PROJECT_KEY, serializeProject(project));
        setWarning(null);
        return true;
      } catch (error) {
        // Reported once until a save works, not for every change that follows.
        if (warning !== SAVE_FAILED_MESSAGE) {
          reportError('The project could not be saved in this browser.', error);
        }
        // Kept, and written along with the next change (or by flush).
        pending ??= project;
        setWarning(SAVE_FAILED_MESSAGE);
        return false;
      }
    };
    const current = run().then((ok) => {
      writing = null;
      if (ok && pending && !held) schedule();
    });
    writing = current;
    return current;
  }

  function schedule() {
    if (timer !== null || writing) return;
    timer = setTimer(() => {
      timer = null;
      void startWriting();
    }, SAVE_INTERVAL_MS);
  }

  return {
    async load() {
      // Taken before the read: if this tab becomes the editing one during it, what was read may
      // be older than the other tab's last write, so the next save waits for another load.
      const couldWrite = canWrite();
      held = true;
      pending = null;
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      if (writing) await writing;
      let record: unknown;
      try {
        record = await store.get(PROJECT_KEY);
      } catch (error) {
        reportError('The saved project could not be read from storage.', error);
        setWarning(UNAVAILABLE_MESSAGE);
        return { status: 'unavailable', message: errorText(error) };
      }
      lastCanWrite = couldWrite;
      if (record === undefined) {
        held = false;
        return { status: 'empty' };
      }
      const text = recordText(record);
      const parsed = typeof record === 'string' ? parseProjectFile(record) : undefined;
      if (parsed?.ok) {
        held = false;
        return { status: 'ok', project: parsed.project };
      }
      return {
        status: 'unreadable',
        reason: parsed ? parsed.reason : 'NOT_JSON',
        message: parsed
          ? parsed.message
          : 'The saved project is not in a format this editor reads.',
        text,
        fileName: 'screen-compiler-unreadable-project.json',
      };
    },

    save(project) {
      checkTakeover();
      if (held) return;
      pending = project;
      schedule();
    },

    async flush() {
      checkTakeover();
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      if (writing) await writing;
      if (pending && !held) await startWriting();
    },

    async startNew(project) {
      held = false;
      lastCanWrite = canWrite();
      pending = project;
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      if (writing) await writing;
      await startWriting();
    },

    getWarning: () => warning,
  };
}

/** `<slug of project name>.screens.json`, for downloading the project. */
export function projectFileName(project: Project): string {
  return `${slugify(project.name)}.screens.json`;
}

// ---------------------------------------------------------------------------------------------
// The meta record

export interface MetaStorage {
  /** When the project was last downloaded (an ISO time), or null. A record that can't be read is null. */
  readLastDownloadedAt: () => Promise<string | null>;
  /** Records the time, or clears it with null. Returns false when the write failed. */
  writeLastDownloadedAt: (at: string | null) => Promise<boolean>;
}

export function createMetaStorage(store: KeyValueStore): MetaStorage {
  return {
    async readLastDownloadedAt() {
      try {
        const record = await store.get(META_KEY);
        if (typeof record !== 'object' || record === null) return null;
        const at = (record as { lastDownloadedAt?: unknown }).lastDownloadedAt;
        return typeof at === 'string' && !Number.isNaN(Date.parse(at)) ? at : null;
      } catch (error) {
        reportError('The last-downloaded time could not be read.', error);
        return null;
      }
    },
    async writeLastDownloadedAt(at) {
      try {
        await store.set(META_KEY, { lastDownloadedAt: at });
        return true;
      } catch (error) {
        reportError('The last-downloaded time could not be saved.', error);
        return false;
      }
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The analysis cache

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * A SHA-256 of the release SHA, the text files sorted by path, the asset paths sorted, and the
 * aliases (in their own order, which decides which one matches first). Asset data isn't in it:
 * the API never sees it.
 */
export async function analysisKey(releaseSha: string, input: AnalyzeInput): Promise<string> {
  const request = buildAnalyzeRequest(input);
  const byPath = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const files = [...request.files]
    .sort((a, b) => byPath(a.path, b.path))
    .map((file) => [file.kind, file.path, file.content]);
  const assetPaths = [...request.assetPaths].sort(byPath);
  const aliases = request.aliases.map((alias) => [alias.prefix, alias.target]);
  return sha256Hex(JSON.stringify([releaseSha, files, assetPaths, aliases]));
}

export interface AnalysisCache {
  /** The saved response when its key is `key` and it still parses; otherwise null. */
  read: (key: string) => Promise<AnalyzeResponse | null>;
  /** Saves the response under `key`. A failure is ignored: the cache is only a shortcut. */
  write: (key: string, response: AnalyzeResponse) => Promise<void>;
}

export function createAnalysisCache(store: KeyValueStore): AnalysisCache {
  return {
    async read(key) {
      try {
        const record = await store.get(ANALYSIS_KEY);
        if (typeof record !== 'object' || record === null) return null;
        const { key: savedKey, response } = record as { key?: unknown; response?: unknown };
        if (savedKey !== key) return null;
        const parsed = analyzeResponseSchema.safeParse(response);
        return parsed.success ? parsed.data : null;
      } catch (error) {
        reportError('The cached analysis could not be read.', error);
        return null;
      }
    },
    async write(key, response) {
      try {
        await store.set(ANALYSIS_KEY, { key, response });
      } catch (error) {
        reportError('The analysis could not be cached.', error);
        // Nothing to do: the next analysis comes from the API.
      }
    },
  };
}
