import { useState, type FormEvent } from 'react';
import { screenComponentName, type Screen, type ScreenId } from '@screen-compiler/shared';
import { useEditorState, useEditorStore } from './EditorContext.tsx';

/** "Screen 1", "Screen 2", ...: the first whose name in PascalCase no screen has yet. */
function freshName(screens: Screen[]): string {
  const taken = new Set(screens.map((s) => screenComponentName(s.name)));
  for (let n = 1; ; n += 1) {
    const name = `Screen ${n}`;
    if (!taken.has(screenComponentName(name))) return name;
  }
}

/** Lists the project's screens, and creates, renames, duplicates, deletes and switches them. */
export function Screens() {
  const store = useEditorStore();
  const screens = useEditorState((s) => s.project.screens);
  const currentId = useEditorState((s) => s.currentScreenId);
  const [renaming, setRenaming] = useState<{ id: ScreenId; draft: string } | null>(null);
  const [confirming, setConfirming] = useState<ScreenId | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const report = (result: { ok: boolean; error?: string }): boolean => {
    setProblem(result.ok ? null : (result.error ?? 'that did not work'));
    return result.ok;
  };

  const submitRename = (event: FormEvent) => {
    event.preventDefault();
    if (renaming && report(store.renameScreen(renaming.id, renaming.draft))) setRenaming(null);
  };

  const cancelRename = () => {
    setRenaming(null);
    setProblem(null);
  };

  return (
    <section aria-label="Screens" className="editor-panel screens">
      <div className="screens-head">
        <h2>Screens</h2>
        <button
          type="button"
          onClick={() => {
            setConfirming(null);
            setRenaming(null);
            report(store.createScreen(freshName(screens)));
          }}
        >
          New screen
        </button>
      </div>
      {problem ? (
        <p role="alert" className="screens-problem">
          {problem}
        </p>
      ) : null}
      <ul className="screens-list">
        {screens.map((screen) => {
          const isCurrent = screen.id === currentId;
          if (renaming?.id === screen.id) {
            return (
              <li key={screen.id}>
                <form onSubmit={submitRename} className="screens-row">
                  <input
                    aria-label={`New name for ${screen.name}`}
                    value={renaming.draft}
                    autoFocus
                    onChange={(e) => setRenaming({ id: screen.id, draft: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') cancelRename();
                    }}
                  />
                  <button type="submit">Save</button>
                  <button type="button" onClick={cancelRename}>
                    Cancel
                  </button>
                </form>
              </li>
            );
          }
          if (confirming === screen.id) {
            return (
              <li key={screen.id}>
                <div
                  role="alertdialog"
                  aria-label={`Delete ${screen.name}`}
                  className="screens-row"
                >
                  <span>Delete {screen.name}? You can undo this.</span>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirming(null);
                      report(store.deleteScreen(screen.id));
                    }}
                  >
                    Delete
                  </button>
                  <button type="button" onClick={() => setConfirming(null)}>
                    Cancel
                  </button>
                </div>
              </li>
            );
          }
          return (
            <li key={screen.id} className="screens-row">
              <button
                type="button"
                className="screens-name"
                aria-current={isCurrent ? 'true' : undefined}
                onClick={() => report(store.switchScreen(screen.id))}
              >
                {screen.name}
              </button>
              <button
                type="button"
                aria-label={`Rename ${screen.name}`}
                onClick={() => {
                  setProblem(null);
                  setConfirming(null);
                  setRenaming({ id: screen.id, draft: screen.name });
                }}
              >
                Rename
              </button>
              <button
                type="button"
                aria-label={`Duplicate ${screen.name}`}
                onClick={() => report(store.duplicateScreen(screen.id))}
              >
                Duplicate
              </button>
              <button
                type="button"
                aria-label={`Delete ${screen.name}`}
                disabled={screens.length <= 1}
                title={screens.length <= 1 ? "The last screen can't be deleted" : undefined}
                onClick={() => {
                  setProblem(null);
                  setConfirming(screen.id);
                }}
              >
                Delete
              </button>
            </li>
          );
        })}
      </ul>
      {screens.length === 1 ? (
        <p className="screens-note">The last screen can't be deleted.</p>
      ) : null}
    </section>
  );
}
