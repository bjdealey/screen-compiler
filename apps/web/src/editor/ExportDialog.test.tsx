// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  CONTRACT_HEADER,
  CONTRACT_VERSION,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  type ExportResponse,
  type Project,
} from '@screen-compiler/shared';
import { fakePersistence } from '../project/persistenceFakes.ts';
import { createEditorStore } from '../project/store.ts';
import { EditorShell } from './EditorShell.tsx';

const project = (): Project => ({
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  name: 'Test',
  settings: defaultSettings(),
  files: [
    { kind: 'source', path: 'src/A.tsx', content: 'export const A = () => null;' },
    { kind: 'css', path: 'src/index.css', content: 'body{}' },
    { kind: 'asset', path: 'src/logo.png', dataUrl: 'data:image/png;base64,AAAA' },
  ],
  screens: [],
});

const code = 'export function SignInScreen() {\n  return <div />;\n}\n';

const exported = (diagnostics: ExportResponse['diagnostics'] = []): ExportResponse => ({
  path: 'src/screens/SignInScreen.tsx',
  componentName: 'SignInScreen',
  code,
  diagnostics,
});

const problem = (line: number, column: number, severity: 'error' | 'warning', message: string) => ({
  path: 'src/screens/SignInScreen.tsx',
  line,
  column,
  severity,
  message,
});

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const writeText = vi.fn<(text: string) => Promise<void>>();
/** What each clicked link would have saved. */
let downloads: { name: string; blob: Blob }[] = [];

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => json(200, exported()));
  writeText.mockReset().mockResolvedValue(undefined);
  downloads = [];
  const blobs = new Map<string, Blob>();
  // jsdom has neither object URLs nor a clipboard, and can't follow a link to save a file.
  vi.stubGlobal('fetch', fetchMock);
  URL.createObjectURL = (blob) => {
    const url = `blob:test/${blobs.size}`;
    blobs.set(url, blob as Blob);
    return url;
  };
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    const blob = blobs.get(this.href);
    if (blob) downloads.push({ name: this.download, blob });
  });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** An editor with two screens, the second of them, "Sign in", on the canvas. */
function setup({ strict = false } = {}) {
  const store = createEditorStore(project());
  store.createScreen('Home');
  store.createScreen('Sign in');
  const analyze = vi.fn(async () => ({ status: 'error' as const, message: 'not analysed' }));
  const shell = <EditorShell store={store} analyze={analyze} />;
  render(strict ? <StrictMode>{shell}</StrictMode> : shell);
  return store;
}

const exportButton = () => screen.getByRole('button', { name: 'Export' });
const dialog = () => screen.getByRole('dialog', { name: 'Export Sign in' });
const button = (name: string) => within(dialog()).getByRole('button', { name });
const exportedCode = () => within(dialog()).getByRole('region', { name: 'Exported code' });
const open = () => {
  exportButton().focus();
  fireEvent.click(exportButton());
};
const openAndWait = async () => {
  open();
  await within(dialog()).findByRole('region', { name: 'Exported code' });
};

describe('export request', () => {
  test('sends the text files, asset paths, settings and current screen', async () => {
    const store = setup();
    await openAndWait();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/export');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      'Content-Type': 'application/json',
      [CONTRACT_HEADER]: String(CONTRACT_VERSION),
    });
    const { files, settings, screens } = store.getState().project;
    expect(screens[1]?.name).toBe('Sign in');
    expect(JSON.parse(init.body as string)).toEqual({
      files: files.filter((file) => file.kind !== 'asset'),
      assetPaths: ['src/logo.png'],
      settings,
      screen: screens[1],
    });
  });

  test('says it is exporting, then shows the code with its file path', async () => {
    let answer = (_response: Response) => {};
    fetchMock.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    setup();
    open();
    const status = within(dialog()).getByRole('status');
    expect(status.textContent).toBe('Exporting…');
    expect(within(dialog()).queryByRole('button', { name: 'Download' })).toBeNull();

    await act(async () => answer(json(200, exported())));

    // The same element, so that screen readers announce the change.
    expect(within(dialog()).getByRole('status')).toBe(status);
    expect(status.textContent).toBe('Export ready.');
    expect(within(dialog()).getByText('src/screens/SignInScreen.tsx')).toBeTruthy();
    expect(exportedCode().textContent).toBe(code);
    expect(within(dialog()).queryByRole('heading', { name: /error|warning/ })).toBeNull();
  });

  test('sends one request under StrictMode', async () => {
    setup({ strict: true });
    await openAndWait();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('exports again, with the latest changes, each time it is opened', async () => {
    const store = setup();
    await openAndWait();
    fireEvent.click(button('Close'));
    act(() => {
      store.putFile({ kind: 'source', path: 'src/B.tsx', content: 'export const B = 1;' });
    });
    await openAndWait();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[1].body).toContain('src/B.tsx');
  });
});

describe('diagnostics', () => {
  const diagnostics = [
    problem(1, 1, 'warning', 'The prop "size" is not on Button, so it was left out.'),
    problem(7, 12, 'error', "Type 'number' is not assignable to type 'string'."),
  ];

  test('lists errors and warnings with their line and column', async () => {
    fetchMock.mockImplementation(async () => json(200, exported(diagnostics)));
    setup();
    await openAndWait();

    expect(within(dialog()).getByRole('heading', { name: '1 error, 1 warning' })).toBeTruthy();
    const items = within(within(dialog()).getByRole('list')).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Warning, line 1, column 1: The prop "size" is not on Button, so it was left out.',
      "Error, line 7, column 12: Type 'number' is not assignable to type 'string'.",
    ]);
  });

  test('Download and Copy still work when there are errors', async () => {
    fetchMock.mockImplementation(async () => json(200, exported(diagnostics)));
    setup();
    await openAndWait();

    fireEvent.click(button('Download'));
    fireEvent.click(button('Copy'));

    expect(downloads.map((d) => d.name)).toEqual(['SignInScreen.tsx']);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(code));
  });
});

test('Download is the one primary button, and a failure is an error Alert', async () => {
  setup();
  await openAndWait();
  const primary = within(dialog())
    .getAllByRole('button')
    .filter((b) => b.classList.contains('bg-primary'));
  expect(primary.map((b) => b.textContent)).toEqual(['Download']);

  writeText.mockRejectedValue(new DOMException('no', 'NotAllowedError'));
  fireEvent.click(button('Copy'));
  const alert = await within(dialog()).findByRole('alert');
  expect(alert.classList).toContain('text-destructive-foreground');
});

describe('download and copy', () => {
  test('Download saves the code as <ScreenName>.tsx', async () => {
    setup();
    await openAndWait();
    fireEvent.click(button('Download'));

    expect(downloads).toHaveLength(1);
    expect(downloads[0]?.name).toBe('SignInScreen.tsx');
    expect(downloads[0]?.blob.type).toBe('text/plain;charset=utf-8');
    expect(await downloads[0]?.blob.text()).toBe(code);
    expect(within(dialog()).getByRole('status').textContent).toBe('Downloaded SignInScreen.tsx.');
  });

  test('says so when the browser refuses the file', async () => {
    URL.createObjectURL = () => {
      throw new Error('blocked');
    };
    setup();
    await openAndWait();
    fireEvent.click(button('Download'));
    expect(within(dialog()).getByRole('alert').textContent).toContain('could not be downloaded');
  });

  test('Copy puts the code on the clipboard and says so', async () => {
    setup();
    await openAndWait();
    fireEvent.click(button('Copy'));

    expect(writeText).toHaveBeenCalledWith(code);
    await waitFor(() =>
      expect(within(dialog()).getByRole('status').textContent).toBe('Copied to the clipboard.'),
    );
  });

  test('says so when the clipboard refuses, and clears that when a retry works', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'));
    setup();
    await openAndWait();
    fireEvent.click(button('Copy'));
    expect((await within(dialog()).findByRole('alert')).textContent).toContain('Couldn’t copy');

    fireEvent.click(button('Copy'));
    await waitFor(() => expect(within(dialog()).queryByRole('alert')).toBeNull());
  });
});

describe('API errors', () => {
  const failures: [string, () => Promise<Response>, string][] = [
    [
      'shows the message of an API error',
      async () =>
        json(422, {
          error: { code: 'UNKNOWN_COMPONENT', message: 'A component on this screen is missing.' },
        }),
      'A component on this screen is missing.',
    ],
    [
      'names the status when the body is unreadable',
      async () => new Response('<html>oops</html>', { status: 500 }),
      'The server answered 500.',
    ],
    [
      'says so when the server cannot be reached',
      async () => {
        throw new TypeError('network down');
      },
      "Couldn't reach the server. Check your connection.",
    ],
    [
      'says so when the reply cannot be read',
      async () => json(200, { code: 'nope' }),
      'The server sent a reply the editor cannot read.',
    ],
    [
      'asks for a reload when the editor is out of date',
      async () => json(409, { error: { code: 'CLIENT_OUTDATED', message: 'Reload' } }),
      'This editor is out of date. Reload the page to keep working.',
    ],
  ];

  test.each(failures)('%s', async (_name, respond, message) => {
    fetchMock.mockImplementation(respond);
    setup();
    open();
    expect((await within(dialog()).findByRole('alert')).textContent).toBe(message);
    expect(within(dialog()).queryByRole('button', { name: 'Download' })).toBeNull();
    expect(within(dialog()).queryByRole('button', { name: 'Copy' })).toBeNull();
    expect(within(dialog()).getByRole('status').textContent).toBe('');
  });

  test('waits and tries once more when the server is busy', async () => {
    fetchMock.mockResolvedValueOnce(
      json(
        429,
        { error: { code: 'CLIENT_BUSY', message: 'A job is already running.' } },
        { 'Retry-After': '0' },
      ),
    );
    setup();
    await openAndWait();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('the dialog', () => {
  test('is modal: the editor behind it is inert, and undo leaves the project alone', async () => {
    const store = setup();
    await openAndWait();

    expect(dialog().getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(dialog());
    expect(document.querySelector('.editor')?.hasAttribute('inert')).toBe(true);
    expect(dialog().closest('[inert]')).toBeNull();
    fireEvent.keyDown(dialog(), { key: 'z', ctrlKey: true });
    expect(store.getState().project.screens).toHaveLength(2);
  });

  test.each([
    ['Close', () => fireEvent.click(button('Close'))],
    ['Escape', () => fireEvent.keyDown(dialog(), { key: 'Escape' })],
  ])('%s closes it and puts focus back on Export', async (_name, dismiss) => {
    setup();
    await openAndWait();
    dismiss();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('.editor')?.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(exportButton());
  });

  test('cannot be opened with no screen to export', () => {
    const store = createEditorStore(project());
    render(<EditorShell store={store} />);
    expect(exportButton().hasAttribute('disabled')).toBe(true);
  });

  test('closes, and cannot be opened, once the tab may no longer edit', async () => {
    const store = createEditorStore(project());
    store.createScreen('Sign in');
    const fake = fakePersistence();
    render(<EditorShell store={store} persistence={fake.persistence} />);
    await openAndWait();

    act(() => fake.tab.set('read-only'));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(exportButton().hasAttribute('disabled')).toBe(true);
    act(() => fake.tab.set('editing'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
