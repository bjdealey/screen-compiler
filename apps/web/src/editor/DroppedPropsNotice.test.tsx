// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  type AnalyzeResponse,
  type Project,
} from '@screen-compiler/shared';
import type { AnalyzeInput, AnalyzeResult } from '../api/client.ts';
import { createEditorStore } from '../project/store.ts';
import { EditorShell } from './EditorShell.tsx';

afterEach(cleanup);

const FILE = 'src/components/Button.tsx';
const text = (value: string) => ({ kind: 'string', value }) as const;

const project = (): Project => ({
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  name: 'Test',
  settings: defaultSettings(),
  files: [{ kind: 'source', path: FILE, content: 'export const Button = () => null' }],
  screens: [
    {
      id: 's1',
      name: 'Home',
      frame: { width: 390, height: 844 },
      root: {
        type: 'group',
        id: 'root',
        direction: 'column',
        gap: 0,
        padding: 0,
        align: 'stretch',
        justify: 'start',
        wrap: false,
        grow: false,
        children: [
          {
            type: 'instance',
            id: 'a',
            component: { file: FILE, exportName: 'Button' },
            props: { label: text('Hi'), size: text('md') },
            children: [],
            grow: false,
          },
        ],
      },
    },
  ],
});

const analysis = (propNames: string[]): AnalyzeResponse => ({
  components: [
    {
      ref: { file: FILE, exportName: 'Button' },
      name: 'Button',
      importKind: 'named',
      props: propNames.map((name) => ({
        name,
        required: false,
        kind: 'string' as const,
        typeText: 'string',
      })),
      children: 'optional',
      problems: [],
      unresolvedImports: [],
    },
  ],
  modules: [],
  styles: [],
  diagnostics: [],
});

describe('dropped props notice', () => {
  test('lists each dropped prop by screen and component, and can be dismissed', async () => {
    const store = createEditorStore(project());
    const run = async (_input: AnalyzeInput): Promise<AnalyzeResult> => ({
      status: 'ok',
      response: analysis(['label']),
    });
    render(<EditorShell store={store} analyze={run} />);

    const notice = await waitFor(() => {
      const banner = document.querySelector('[data-banner="dropped-props"]');
      expect(banner).not.toBeNull();
      return banner as HTMLElement;
    });
    expect(notice.textContent).toContain('Home: Button size (no longer exists)');
    expect(notice.textContent).not.toContain('label');

    act(() => {
      store.undo();
    });
    expect(document.querySelector('[data-banner="dropped-props"]')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(document.querySelector('[data-banner="dropped-props"]')).toBeNull();
  });

  test('says nothing when every prop still fits', async () => {
    const store = createEditorStore(project());
    const run = async (_input: AnalyzeInput): Promise<AnalyzeResult> => ({
      status: 'ok',
      response: analysis(['label', 'size']),
    });
    render(<EditorShell store={store} analyze={run} />);
    await waitFor(() => expect(store.getState().analysis).not.toBeNull());
    expect(document.querySelector('[data-banner="dropped-props"]')).toBeNull();
    expect(store.getState().canUndo).toBe(false);
  });
});
