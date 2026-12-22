import { useEffect, useState } from 'react';
import { productName } from '@screen-compiler/shared';
import type { EditorStore } from '../project/store.ts';
import type { AnalyzeInput, AnalyzeResult } from '../api/client.ts';
import { EditorStoreProvider } from './EditorContext.tsx';
import { Inspector } from './Inspector.tsx';
import { Layers } from './Layers.tsx';
import { Library } from './Library.tsx';
import { Screens } from './Screens.tsx';
import { Settings } from './Settings.tsx';
import { useAnalysis } from './useAnalysis.ts';
import { PreviewFrame } from '../canvas/PreviewFrame.tsx';
import { useUndoShortcuts } from './useUndoShortcuts.ts';
import './editor.css';

export interface EditorShellProps {
  store: EditorStore;
  /** Sends the files to the API. Tests inject one; the editor uses the real client. */
  analyze?: (input: AnalyzeInput) => Promise<AnalyzeResult>;
}

/** The editor page: library and layers on the left, canvas in the centre, inspector on the right. */
export function EditorShell({ store, analyze }: EditorShellProps) {
  const { outdated, error } = useAnalysis(store, analyze);
  useUndoShortcuts(store);
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    document.title = productName;
  }, []);

  return (
    <EditorStoreProvider store={store}>
      <div className="editor">
        <header className="editor-header">
          <h1>{productName}</h1>
          <button
            type="button"
            aria-expanded={settingsOpen}
            aria-controls="project-settings"
            onClick={() => setSettingsOpen((open) => !open)}
          >
            Settings
          </button>
        </header>
        {settingsOpen ? (
          <div id="project-settings" className="editor-settings">
            <Settings />
          </div>
        ) : null}
        {outdated ? (
          <div role="alert" className="editor-banner">
            This editor is out of date. Reload the page to keep working.
            <button type="button" onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        ) : null}
        {error ? (
          <div role="status" className="editor-banner editor-banner-warning">
            {error}
          </div>
        ) : null}
        <div className="editor-body">
          <div className="editor-left">
            <Screens />
            <aside aria-label="Library" className="editor-panel" data-region="library">
              <Library />
            </aside>
            <aside aria-label="Layers" className="editor-panel" data-region="layers">
              <Layers />
            </aside>
          </div>
          <main aria-label="Canvas" className="editor-canvas" data-region="canvas">
            <PreviewFrame />
          </main>
          <aside aria-label="Inspector" className="editor-panel" data-region="inspector">
            <Inspector />
          </aside>
        </div>
      </div>
    </EditorStoreProvider>
  );
}
