// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  serializeProject,
  type Project,
} from '@screen-compiler/shared';
import {
  newProject,
  openProjectFile,
  openProjectText,
  projectDownload,
  saveTextFile,
  startNewProject,
} from './projectFileActions.ts';
import { fakePersistence } from './persistenceFakes.ts';
import { META_KEY, PROJECT_KEY } from './storage.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const project = (): Project => ({ ...newProject(), name: 'Hello World' });

describe('newProject', () => {
  test('is an empty current-version project', () => {
    expect(newProject()).toMatchObject({
      format: PROJECT_FORMAT,
      version: PROJECT_VERSION,
      name: 'Untitled',
      files: [],
      screens: [],
    });
  });
});

describe('startNewProject', () => {
  const T0 = { lastDownloadedAt: '2026-01-02T03:04:05.000Z' };

  test('forgets the download time, then replaces the saved copy with an empty project', async () => {
    const t = fakePersistence({ initial: { [PROJECT_KEY]: '{"a":1}', [META_KEY]: T0 } });
    const startNew = vi.spyOn(t.persistence.storage, 'startNew');
    const seenAtStart: unknown[] = [];
    startNew.mockImplementation(async () => {
      seenAtStart.push(t.data.get(META_KEY));
    });
    const started = await startNewProject(t.persistence);
    expect(started).toEqual(newProject());
    expect(startNew).toHaveBeenCalledWith(started);
    // The time was already gone when the saved copy was replaced.
    expect(seenAtStart).toEqual([{ lastDownloadedAt: null }]);
    expect(t.data.get(META_KEY)).toEqual({ lastDownloadedAt: null });
  });

  test('saves the empty project', async () => {
    const t = fakePersistence({ initial: { [PROJECT_KEY]: '{"a":1}', [META_KEY]: T0 } });
    await startNewProject(t.persistence);
    expect(JSON.parse(String(t.data.get(PROJECT_KEY)))).toMatchObject({
      name: 'Untitled',
      files: [],
      screens: [],
    });
  });
});

describe('projectDownload', () => {
  test('names the file after the project and holds its serialization', () => {
    expect(projectDownload(project())).toEqual({
      fileName: 'hello-world.screens.json',
      text: serializeProject(project()),
    });
  });
});

describe('saveTextFile', () => {
  test('clicks a download link for the text, then removes it', async () => {
    vi.useFakeTimers();
    const created = vi.fn(() => 'blob:x');
    const revoked = vi.fn();
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: revoked });
    let link: HTMLAnchorElement | undefined;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      link = this.cloneNode() as HTMLAnchorElement;
    });
    saveTextFile('a.screens.json', '{}');
    if (!link) throw new Error('no link was clicked');
    expect(link.download).toBe('a.screens.json');
    expect(link.href).toBe('blob:x');
    expect(document.querySelector('a[download]')).toBeNull();
    expect(revoked).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoked).toHaveBeenCalledWith('blob:x');
  });
});

describe('openProjectText', () => {
  test('returns a valid project', () => {
    const result = openProjectText(serializeProject(project()));
    expect(result).toEqual({ ok: true, project: project() });
  });

  test('returns the parser’s message', () => {
    expect(openProjectText('{')).toEqual({
      ok: false,
      messages: ['This file is not valid JSON, so it can’t be a project.'],
    });
  });

  test('returns every limit problem', () => {
    const p = project();
    p.files = [
      { kind: 'source', path: 'src/A.tsx', content: 'x'.repeat(600 * 1024) },
      { kind: 'source', path: 'src/B.tsx', content: 'x'.repeat(600 * 1024) },
    ];
    const result = openProjectText(serializeProject(p));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.messages).toHaveLength(2);
  });
});

describe('openProjectFile', () => {
  test('reads a file', async () => {
    const file = new File([serializeProject(project())], 'p.screens.json');
    expect(await openProjectFile(file)).toEqual({ ok: true, project: project() });
  });

  test('refuses a file that cannot be read', async () => {
    const file = { size: 1, text: () => Promise.reject(new Error('gone')) } as unknown as Blob;
    expect(await openProjectFile(file)).toEqual({
      ok: false,
      messages: ['This file could not be read.'],
    });
  });

  test('refuses a file over the limit without reading it', async () => {
    const text = vi.fn();
    const file = { size: 11 * 1024 * 1024, text } as unknown as Blob;
    const result = await openProjectFile(file);
    expect(result.ok).toBe(false);
    expect(text).not.toHaveBeenCalled();
  });
});
