import { describe, expect, test } from 'vitest';
import {
  LIMITS,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  serializeProject,
  type Limits,
  type Project,
} from '@screen-compiler/shared';
import {
  checkUpload,
  defaultPastePath,
  parseTargetDir,
  pastedFile,
  prepareUpload,
  withFiles,
  type UploadInput,
} from './uploads.ts';

const input = (
  name: string,
  body: string | number[] = '',
  extra: Partial<UploadInput> = {},
): UploadInput => ({
  name: name.slice(name.lastIndexOf('/') + 1),
  readBytes: () =>
    Promise.resolve(
      typeof body === 'string' ? new TextEncoder().encode(body) : Uint8Array.from(body),
    ),
  ...extra,
});

const folderFile = (relativePath: string, body = ''): UploadInput =>
  input(relativePath, body, { relativePath });

const project = (files: Project['files'] = []): Project => ({
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  name: 'Test',
  settings: defaultSettings(),
  files,
  screens: [],
});

const limits = (over: Partial<Limits>): Limits => ({ ...LIMITS, ...over });

describe('prepareUpload', () => {
  test('a folder upload drops the folder name and keeps the rest', async () => {
    const result = await prepareUpload(
      [
        folderFile('components/Button.tsx', 'export const Button = 1;'),
        folderFile('components/forms/Input.tsx', 'export const Input = 1;'),
      ],
      'src/components',
    );
    expect(result.files.map((f) => f.path)).toEqual([
      'src/components/Button.tsx',
      'src/components/forms/Input.tsx',
    ]);
    expect(result.skipped).toEqual([]);
    expect(result.refused).toEqual([]);
  });

  test('picked files go straight into the target folder', async () => {
    const result = await prepareUpload(
      [input('index.css', 'body{}'), input('helpers.ts', 'x')],
      'src',
    );
    expect(result.files).toEqual([
      { kind: 'css', path: 'src/index.css', content: 'body{}' },
      { kind: 'source', path: 'src/helpers.ts', content: 'x' },
    ]);
  });

  test('reads text as text, and images and fonts as data URLs', async () => {
    const result = await prepareUpload(
      [input('logo.png', [1, 2, 3]), input('Inter.woff2', [255, 0]), input('icon.svg', '<svg/>')],
      'src/assets',
    );
    expect(result.files).toEqual([
      { kind: 'asset', path: 'src/assets/logo.png', dataUrl: 'data:image/png;base64,AQID' },
      { kind: 'asset', path: 'src/assets/Inter.woff2', dataUrl: 'data:font/woff2;base64,/wA=' },
      {
        kind: 'asset',
        path: 'src/assets/icon.svg',
        dataUrl: `data:image/svg+xml;base64,${btoa('<svg/>')}`,
      },
    ]);
  });

  test('lists what it skipped and why', async () => {
    const result = await prepareUpload(
      [
        folderFile('kit/Button.tsx', 'a'),
        folderFile('kit/notes.md'),
        folderFile('kit/Button.test.tsx'),
        folderFile('kit/Button.stories.tsx'),
        folderFile('kit/node_modules/x/index.ts'),
        folderFile('kit/__tests__/a.ts'),
      ],
      'src',
    );
    expect(result.files.map((f) => f.path)).toEqual(['src/Button.tsx']);
    expect(result.skipped).toEqual([
      { name: 'kit/notes.md', reason: 'EXTENSION' },
      { name: 'kit/Button.test.tsx', reason: 'TEST_OR_STORY' },
      { name: 'kit/Button.stories.tsx', reason: 'TEST_OR_STORY' },
      { name: 'kit/node_modules/x/index.ts', reason: 'IGNORED_FOLDER' },
      { name: 'kit/__tests__/a.ts', reason: 'IGNORED_FOLDER' },
    ]);
  });

  test('refuses a file that is too big before reading it', async () => {
    let read = false;
    const big = input('Huge.tsx', '', {
      size: 600 * 1024,
      readBytes: () => {
        read = true;
        return Promise.resolve(new Uint8Array());
      },
    });
    const result = await prepareUpload([big], 'src');
    expect(read).toBe(false);
    expect(result.refused).toHaveLength(1);
    expect(result.refused[0]).toContain('src/Huge.tsx');
  });

  test('refuses an image that is only too big once it is a data URL, before reading it', async () => {
    let read = false;
    const png = input('logo.png', '', {
      size: 8 * 1024 * 1024,
      readBytes: () => {
        read = true;
        return Promise.resolve(new Uint8Array());
      },
    });
    const result = await prepareUpload([png], 'src/assets');
    expect(read).toBe(false);
    expect(result.files).toEqual([]);
    expect(result.refused).toEqual([
      'src/assets/logo.png would be 10.7 MB as a data URL; a project can be at most 10.0 MB.',
    ]);
  });

  test('accepts a 600 KB image: assets are not held to the text file limit', async () => {
    const png = input('photo.png', [1, 2, 3], { size: 600 * 1024 });
    const result = await prepareUpload([png], 'src/assets');
    expect(result.refused).toEqual([]);
    expect(result.files.map((f) => f.path)).toEqual(['src/assets/photo.png']);
  });

  test('refuses many assets that are each under the cap but over the limit together, without reading any', async () => {
    let reads = 0;
    const pngs = Array.from({ length: 5 }, (_, i) =>
      input(`img${i}.png`, '', {
        size: 3 * 1024 * 1024,
        readBytes: () => {
          reads += 1;
          return Promise.resolve(new Uint8Array());
        },
      }),
    );
    const result = await prepareUpload(pngs, 'src/assets');
    expect(reads).toBe(0);
    expect(result.files).toEqual([]);
    expect(result.refused).toHaveLength(1);
    expect(result.refused[0]).toMatch(
      /^Adding src\/assets\/img0\.png, src\/assets\/img1\.png, src\/assets\/img2\.png and 2 more would take the project past a limit: /,
    );
    expect(result.refused[0]).toContain('at most 10.0 MB');
  });

  test('counts the project as it is now against the limit', async () => {
    const png = (read: () => void) =>
      input('a.png', '', {
        size: 1024 * 1024,
        readBytes: () => {
          read();
          return Promise.resolve(new Uint8Array());
        },
      });
    const small = await prepareUpload([png(() => undefined)], 'src', LIMITS, project());
    expect(small.refused).toEqual([]);
    let reads = 0;
    const full = await prepareUpload(
      [png(() => (reads += 1))],
      'src',
      LIMITS,
      project([
        { kind: 'css', path: 'other.css', content: 'x'.repeat(LIMITS.maxProjectBytes - 1000) },
      ]),
    );
    expect(reads).toBe(0);
    expect(full.refused).toHaveLength(1);
    expect(full.refused[0]).toContain('src/a.png');
  });

  describe('files that replace files already in the project', () => {
    const css = (path: string, bytes: number): Project['files'][number] => ({
      kind: 'css',
      path,
      content: 'x'.repeat(bytes),
    });
    const sizeOf = (p: Project) => new TextEncoder().encode(serializeProject(p)).length;
    const counting = (name: string, bytes: number, reads: { count: number }): UploadInput =>
      input(name, 'x'.repeat(bytes), {
        size: bytes,
        readBytes: () => {
          reads.count += 1;
          return Promise.resolve(new TextEncoder().encode('x'.repeat(bytes)));
        },
      });

    test('a near-full project can re-upload same-sized files at taken paths', async () => {
      const names = ['A', 'B', 'C', 'D'];
      const existing = project(names.map((n) => css(`src/components/${n}.css`, 500)));
      const tight = limits({ maxProjectBytes: sizeOf(existing) + 20 });
      const reads = { count: 0 };
      const result = await prepareUpload(
        names.map((n) => counting(`${n}.css`, 500, reads)),
        'src/components',
        tight,
        existing,
      );
      expect(result.refused).toEqual([]);
      expect(reads.count).toBe(4);
      expect(result.files.map((f) => f.path)).toEqual(names.map((n) => `src/components/${n}.css`));
    });

    test('the same size at a new path is still refused, without reading', async () => {
      const existing = project([css('src/components/A.css', 500)]);
      const tight = limits({ maxProjectBytes: sizeOf(existing) + 20 });
      const reads = { count: 0 };
      const result = await prepareUpload(
        [counting('B.css', 500, reads)],
        'src/components',
        tight,
        existing,
      );
      expect(reads.count).toBe(0);
      expect(result.files).toEqual([]);
      expect(result.refused).toHaveLength(1);
      expect(result.refused[0]).toContain('src/components/B.css');
    });

    test('only the growth of a replaced file counts', async () => {
      const existing = project([css('src/A.css', 500)]);
      const tight = limits({ maxProjectBytes: sizeOf(existing) + 100 });
      const reads = { count: 0 };
      const fits = await prepareUpload([counting('A.css', 580, reads)], 'src', tight, existing);
      expect(fits.refused).toEqual([]);
      const over = await prepareUpload([counting('A.css', 650, reads)], 'src', tight, existing);
      expect(over.files).toEqual([]);
      expect(over.refused).toHaveLength(1);
      expect(over.refused[0]).toContain('src/A.css');
    });

    test('an image replaced by a same-sized image is accepted', async () => {
      const size = 3000;
      const stored = Math.ceil(size / 3) * 4 + 40;
      const existing = project([
        {
          kind: 'asset',
          path: 'src/hero.png',
          dataUrl: `data:image/png;base64,${'A'.repeat(stored - 22)}`,
        },
      ]);
      const tight = limits({ maxProjectBytes: sizeOf(existing) + 20 });
      const png = input('hero.png', [1, 2, 3], { size });
      expect((await prepareUpload([png], 'src', tight, existing)).refused).toEqual([]);
      const other = input('other.png', [1, 2, 3], { size });
      expect((await prepareUpload([other], 'src', tight, existing)).refused).toHaveLength(1);
    });

    test('a file that a later one at the same path replaces is not judged', async () => {
      const reads = { count: 0 };
      const result = await prepareUpload(
        [counting('a.ts', 600 * 1024, reads), counting('a.ts', 10, reads)],
        'src',
        LIMITS,
        project(),
      );
      expect(result.refused).toEqual([]);
      expect(reads.count).toBe(1);
      expect(result.files).toHaveLength(1);
    });
  });

  test('a file that cannot be read is named, and nothing is added', async () => {
    const broken = input('Broken.tsx', '', {
      readBytes: () => Promise.reject(new Error('NotReadableError')),
    });
    const result = await prepareUpload([input('Fine.tsx', 'x'), broken], 'src');
    expect(result.files).toEqual([]);
    expect(result.refused).toEqual(["src/Broken.tsx couldn't be read."]);
  });

  test('a later file at the same path wins', async () => {
    const result = await prepareUpload([input('a.ts', '1'), input('a.ts', '2')], 'src');
    expect(result.files).toEqual([{ kind: 'source', path: 'src/a.ts', content: '2' }]);
  });
});

describe('pasted source', () => {
  test('is prefilled with <components folder>/Untitled.tsx', () => {
    expect(defaultPastePath('src/components', [])).toBe('src/components/Untitled.tsx');
    expect(defaultPastePath('src/ui/', [])).toBe('src/ui/Untitled.tsx');
  });

  test('starts at the first free path', () => {
    const files = ['a/Untitled.tsx', 'a/Untitled-2.tsx', 'a/Untitled-4.tsx'];
    const path = (taken: string[]) =>
      defaultPastePath(
        'a',
        taken.map((p) => ({ path: p })),
      );
    expect(path(files.slice(0, 1))).toBe('a/Untitled-2.tsx');
    expect(path(files)).toBe('a/Untitled-3.tsx');
    expect(path(['b/Untitled.tsx'])).toBe('a/Untitled.tsx');
  });

  test('becomes a file at the full path typed', () => {
    expect(pastedFile(' src/components/Card.tsx ', 'export {}')).toEqual({
      ok: true,
      file: { kind: 'source', path: 'src/components/Card.tsx', content: 'export {}' },
    });
    expect(pastedFile('src/theme.css', 'a{}')).toEqual({
      ok: true,
      file: { kind: 'css', path: 'src/theme.css', content: 'a{}' },
    });
  });

  test.each(['', '/abs/a.tsx', 'src/../a.tsx', 'src//a.tsx', 'src\\a.tsx'])(
    'refuses the invalid path %j',
    (path) => {
      expect(pastedFile(path, 'x').ok).toBe(false);
    },
  );

  test.each<[string, RegExp]>([
    ['src/a.png', /^Pasted source must be a \.ts, \.tsx or \.css file\.$/],
    ['src/a', /^Pasted source must be a \.ts, \.tsx or \.css file\.$/],
    ['src/a.test.tsx', /src\/a\.test\.tsx is a test, spec or stories file\./],
    ['src/node_modules/a.ts', /src\/node_modules\/a\.ts is inside node_modules or __tests__\./],
  ])('refuses %s with a reason', (path, expected) => {
    const result = pastedFile(path, 'x');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(expected);
  });
});

describe('parseTargetDir', () => {
  test('trims and drops a trailing slash', () => {
    expect(parseTargetDir(' src/lib/ ')).toEqual({ ok: true, dir: 'src/lib' });
  });
  test.each(['', '  ', '/src', 'a/../b', '/'])('refuses %j', (text) => {
    expect(parseTargetDir(text).ok).toBe(false);
  });
});

describe('checkUpload', () => {
  const css = (path: string, content = ''): Project['files'][number] => ({
    kind: 'css',
    path,
    content,
  });

  test('is empty when the project would stay within the limits', () => {
    expect(checkUpload(project(), [css('a.css')])).toEqual([]);
  });

  test('names a file that is too big and the reason', () => {
    const problems = checkUpload(
      project(),
      [css('src/big.css', 'x'.repeat(11))],
      limits({ maxFileBytes: 10 }),
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('src/big.css');
    expect(problems[0]).toContain('at most');
  });

  test('counts the files already in the project', () => {
    const existing = [css('a.css'), css('b.css')];
    const problems = checkUpload(project(existing), [css('c.css')], limits({ maxTextFiles: 2 }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('3');
  });

  test('a replaced file is not counted twice', () => {
    const existing = [css('a.css'), css('b.css')];
    expect(
      checkUpload(project(existing), [css('b.css', 'x')], limits({ maxTextFiles: 2 })),
    ).toEqual([]);
  });

  test('refuses an upload that takes the project past its size', () => {
    const problems = checkUpload(
      project(),
      [css('a.css', 'x'.repeat(200))],
      limits({ maxProjectBytes: 100 }),
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('limit');
  });
});

describe('checkUpload naming the uploaded files', () => {
  const css = (path: string, content = ''): Project['files'][number] => ({
    kind: 'css',
    path,
    content,
  });
  const asset = (path: string, size: number): Project['files'][number] => ({
    kind: 'asset',
    path,
    dataUrl: `data:image/png;base64,${'A'.repeat(size)}`,
  });

  test('a single file that breaks the file count is named', () => {
    const problems = checkUpload(
      project([css('a.css'), css('b.css')]),
      [css('src/c.css')],
      limits({ maxTextFiles: 2 }),
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('Adding src/c.css would take the project past a limit');
  });

  test('a single file that breaks the project size is named', () => {
    const problems = checkUpload(
      project(),
      [asset('src/assets/hero.png', 500)],
      limits({ maxProjectBytes: 100 }),
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('Adding src/assets/hero.png would take the project past');
    expect(problems[0]).toContain('at most');
  });

  test('several files: the largest are named, then "and N more"', () => {
    const problems = checkUpload(
      project(),
      [
        asset('s.png', 10),
        asset('big.png', 400),
        asset('mid.png', 200),
        asset('low.png', 20),
        asset('tiny.png', 5),
      ],
      limits({ maxProjectBytes: 100 }),
    );
    expect(problems[0]).toContain('Adding big.png, mid.png, low.png and 2 more would take');
  });

  test('two files are joined with "and"', () => {
    const problems = checkUpload(
      project([css('a.css')]),
      [css('b.css'), css('c.css')],
      limits({ maxTextFiles: 2 }),
    );
    expect(problems[0]).toContain('Adding b.css and c.css would take');
  });
});

describe('withFiles', () => {
  test('replaces a file at a taken path and adds the rest', () => {
    const before = project([
      { kind: 'css', path: 'a.css', content: 'old' },
      { kind: 'css', path: 'b.css', content: 'b' },
    ]);
    const after = withFiles(before, [
      { kind: 'css', path: 'a.css', content: 'new' },
      { kind: 'css', path: 'c.css', content: 'c' },
    ]);
    expect(after.files).toEqual([
      { kind: 'css', path: 'a.css', content: 'new' },
      { kind: 'css', path: 'b.css', content: 'b' },
      { kind: 'css', path: 'c.css', content: 'c' },
    ]);
    expect(before.files).toHaveLength(2);
  });
});
