import { describe, expect, it } from 'vitest';
import {
  editorToPreviewSchema,
  parseEditorToPreview,
  parsePreviewToEditor,
  PREVIEW_PROTOCOL,
  previewToEditorSchema,
  type EditorToPreview,
  type PreviewToEditor,
  type Screen,
} from './index.ts';

const screen: Screen = {
  id: 's1',
  name: 'Home',
  frame: { width: 390, height: 844 },
  root: {
    type: 'group',
    id: 'g1',
    direction: 'column',
    gap: 8,
    padding: 0,
    align: 'stretch',
    justify: 'start',
    wrap: false,
    grow: false,
    children: [],
  },
};

const editorMessages: EditorToPreview[] = [
  {
    type: 'load',
    protocol: 1,
    modules: [
      {
        path: 'src/components/Button.tsx',
        code: 'exports.Button = () => null;',
        imports: { react: { kind: 'react', module: 'react' } },
      },
    ],
    styles: [
      {
        path: 'src/button.css',
        css: '.a{color:red}',
        urls: [{ placeholder: '__url_0__', path: null }],
        imports: [],
        tailwind: false,
      },
    ],
    globalStyles: ['src/button.css'],
    assets: { 'src/avatar.svg': 'data:image/svg+xml;base64,AAAA' },
    components: [
      {
        ref: { file: 'src/components/Button.tsx', exportName: 'Button' },
        name: 'Button',
        unresolvedImports: [],
      },
    ],
    tailwind: false,
  },
  { type: 'render', protocol: 1, revision: 3, screen, mode: 'edit' },
  { type: 'scrollBy', protocol: 1, dx: 0, dy: -40 },
];

const previewMessages: PreviewToEditor[] = [
  { type: 'ready', protocol: 1 },
  {
    type: 'rendered',
    protocol: 1,
    revision: 3,
    scroll: { x: 0, y: 10, width: 390, height: 1200 },
    rects: [{ id: 'n1', x: 1, y: 2, width: 3, height: 4 }],
  },
  { type: 'renderError', protocol: 1, nodeId: 'n1', message: 'boom' },
  { type: 'loadError', protocol: 1, path: 'src/components/Button.tsx', message: 'bad' },
];

describe('PREVIEW_PROTOCOL', () => {
  it('is 1', () => {
    expect(PREVIEW_PROTOCOL).toBe(1);
  });
});

describe('editorToPreviewSchema', () => {
  it.each(editorMessages.map((m) => [m.type, m] as const))('accepts %s', (_type, message) => {
    expect(editorToPreviewSchema.parse(message)).toEqual(message);
    expect(parseEditorToPreview(message)).toEqual(message);
  });

  it('drops another protocol', () => {
    for (const message of editorMessages) {
      expect(parseEditorToPreview({ ...message, protocol: 2 })).toBeNull();
      expect(parseEditorToPreview({ ...message, protocol: undefined })).toBeNull();
    }
  });

  it('drops unknown types, extra keys and non-objects', () => {
    expect(parseEditorToPreview({ type: 'ready', protocol: 1 })).toBeNull();
    expect(parseEditorToPreview({ type: 'scrollBy', protocol: 1, dx: 1, dy: 1, x: 1 })).toBeNull();
    for (const data of [null, undefined, 'load', 42, [], {}]) {
      expect(parseEditorToPreview(data)).toBeNull();
    }
  });

  it('drops bad fields', () => {
    expect(parseEditorToPreview({ type: 'scrollBy', protocol: 1, dx: 'a', dy: 1 })).toBeNull();
    expect(parseEditorToPreview({ type: 'scrollBy', protocol: 1, dx: Infinity, dy: 1 })).toBeNull();
    expect(
      parseEditorToPreview({ type: 'render', protocol: 1, revision: -1, screen, mode: 'edit' }),
    ).toBeNull();
    expect(
      parseEditorToPreview({ type: 'render', protocol: 1, revision: 1, screen, mode: 'other' }),
    ).toBeNull();
  });
});

describe('previewToEditorSchema', () => {
  it.each(previewMessages.map((m) => [m.type, m] as const))('accepts %s', (_type, message) => {
    expect(previewToEditorSchema.parse(message)).toEqual(message);
    expect(parsePreviewToEditor(message)).toEqual(message);
  });

  it('drops another protocol, unknown types and non-objects', () => {
    for (const message of previewMessages) {
      expect(parsePreviewToEditor({ ...message, protocol: 2 })).toBeNull();
    }
    expect(parsePreviewToEditor({ type: 'scrollBy', protocol: 1, dx: 1, dy: 1 })).toBeNull();
    expect(parsePreviewToEditor('ready')).toBeNull();
    expect(parsePreviewToEditor(null)).toBeNull();
  });
});
