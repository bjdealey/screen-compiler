import { useEffect, useRef, useState } from 'react';
import { productName } from '@screen-compiler/shared';
import type { Persistence } from '../project/persistence.ts';
import type { EditorStore } from '../project/store.ts';
import type { AnalyzeInput, AnalyzeResult } from '../api/client.ts';
import { EditorStoreProvider, ReadOnlyProvider } from './EditorContext.tsx';
import { DroppedPropsNotice } from './DroppedPropsNotice.tsx';
import { ExportButton, ExportDialog } from './ExportDialog.tsx';
import { Inspector } from './Inspector.tsx';
import { Layers } from './Layers.tsx';
import { Library } from './Library.tsx';
import { ProjectMenu } from './ProjectMenu.tsx';
import { Screens } from './Screens.tsx';
import { Settings } from './Settings.tsx';
import { useAnalysis } from './useAnalysis.ts';
import { Canvas } from '../canvas/Canvas.tsx';
import { Alert, AlertAction } from '../ui/alert.tsx';
import { Button } from '../ui/button.tsx';
import { useSaveWarning, useTabState } from './usePersistenceState.ts';
import { useUndoShortcuts } from './useUndoShortcuts.ts';

export interface EditorShellProps {
  store: EditorStore;
  /** Sends the files to the API. Tests inject one; the editor uses the real client. */
  analyze?: (input: AnalyzeInput) => Promise<AnalyzeResult>;
  /**
   * What the editor keeps in the browser. Without it nothing is saved or cached and the tab
   * always edits (tests, and anywhere the project isn't stored).
   */
  persistence?: Persistence;
  /** True while the project is being read again after this tab took over editing. */
  reloading?: boolean;
}

/** The editor page: library and layers on the left, canvas in the centre, inspector on the right. */
export function EditorShell({ store, analyze, persistence, reloading = false }: EditorShellProps) {
  const { outdated, error, dropped, dismissDropped } = useAnalysis(store, analyze, persistence);
  const warning = useSaveWarning(persistence);
  const tab = useTabState(persistence);
  // Only the tab that holds the lock edits: until it says so, and while the project is read
  // again after a takeover, nothing in the editor responds.
  const readOnly = tab.mode !== 'editing' || reloading;
  const [exportOpen, setExportOpen] = useState(false);
  // The export dialog is modal: nothing behind it, shortcuts included, changes the project.
  const exporting = exportOpen && !readOnly;
  useUndoShortcuts(store, !readOnly && !exporting);
  const exportButton = useRef<HTMLButtonElement>(null);
  const wasExporting = useRef(false);
  useEffect(() => {
    // Here and not in the dialog: the button can take focus only once the editor isn't inert.
    if (wasExporting.current && !exporting) exportButton.current?.focus();
    wasExporting.current = exporting;
  }, [exporting]);
  useEffect(() => {
    if (readOnly) setExportOpen(false);
  }, [readOnly]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    document.title = productName;
  }, []);

  return (
    <EditorStoreProvider store={store}>
      <ReadOnlyProvider readOnly={readOnly}>
        <div className="editor" inert={exporting}>
          <header className="editor-header">
            <h1>{productName}</h1>
            <ProjectMenu persistence={persistence} />
            <Button
              variant="outline"
              size="sm"
              aria-expanded={settingsOpen}
              aria-controls="project-settings"
              disabled={readOnly}
              onClick={() => setSettingsOpen((open) => !open)}
            >
              Settings
            </Button>
            <ExportButton ref={exportButton} onClick={() => setExportOpen(true)} />
          </header>
          {tab.reason ? (
            <Alert
              role="status"
              className="editor-banner rounded-none border-x-0 border-t-0"
              data-banner="read-only"
            >
              {tab.reason}
            </Alert>
          ) : null}
          {warning ? (
            <Alert
              variant="warning"
              className="editor-banner rounded-none border-x-0 border-t-0"
              data-banner="save-warning"
            >
              {warning}
            </Alert>
          ) : null}
          {settingsOpen ? (
            <div id="project-settings" className="editor-settings" inert={readOnly}>
              <Settings />
            </div>
          ) : null}
          {outdated ? (
            <Alert variant="warning" className="editor-banner rounded-none border-x-0 border-t-0">
              This editor is out of date. Reload the page to keep working.
              <AlertAction>
                <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
                  Reload
                </Button>
              </AlertAction>
            </Alert>
          ) : null}
          {error ? (
            <Alert
              variant="warning"
              role="status"
              className="editor-banner rounded-none border-x-0 border-t-0"
            >
              {error}
            </Alert>
          ) : null}
          <DroppedPropsNotice dropped={dropped} onDismiss={dismissDropped} />
          <div className="editor-body" inert={readOnly}>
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
              <Canvas />
            </main>
            <aside aria-label="Inspector" className="editor-panel" data-region="inspector">
              <Inspector />
            </aside>
          </div>
        </div>
        {exporting ? <ExportDialog onClose={() => setExportOpen(false)} /> : null}
      </ReadOnlyProvider>
    </EditorStoreProvider>
  );
}
