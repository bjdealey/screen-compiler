import { useState, type FormEvent } from 'react';
import { screenComponentName, type Screen, type ScreenId } from '@screen-compiler/shared';
import { Alert } from '../ui/alert.tsx';
import { Button } from '../ui/button.tsx';
import { Input } from '../ui/fields.tsx';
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
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setConfirming(null);
            setRenaming(null);
            report(store.createScreen(freshName(screens)));
          }}
        >
          New screen
        </Button>
      </div>
      {problem ? (
        <Alert variant="error" className="screens-problem">
          {problem}
        </Alert>
      ) : null}
      <ul className="screens-list">
        {screens.map((screen) => {
          const isCurrent = screen.id === currentId;
          if (renaming?.id === screen.id) {
            return (
              <li key={screen.id}>
                <form onSubmit={submitRename} className="screens-row">
                  <Input
                    className="min-w-24 flex-1"
                    aria-label={`New name for ${screen.name}`}
                    value={renaming.draft}
                    autoFocus
                    onChange={(e) => setRenaming({ id: screen.id, draft: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') cancelRename();
                    }}
                  />
                  <Button type="submit" size="xs">
                    Save
                  </Button>
                  <Button variant="outline" size="xs" onClick={cancelRename}>
                    Cancel
                  </Button>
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
                  <Button
                    variant="destructive"
                    size="xs"
                    onClick={() => {
                      setConfirming(null);
                      report(store.deleteScreen(screen.id));
                    }}
                  >
                    Delete
                  </Button>
                  <Button variant="outline" size="xs" onClick={() => setConfirming(null)}>
                    Cancel
                  </Button>
                </div>
              </li>
            );
          }
          return (
            <li key={screen.id} className="screens-row">
              <Button
                variant="ghost"
                size="sm"
                className="screens-name min-w-24 flex-1 shrink justify-start aria-[current=true]:bg-selection-muted aria-[current=true]:font-semibold aria-[current=true]:text-selection-foreground"
                title={screen.name}
                aria-current={isCurrent ? 'true' : undefined}
                onClick={() => report(store.switchScreen(screen.id))}
              >
                <span className="truncate">{screen.name}</span>
              </Button>
              <div className="screens-actions">
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={`Rename ${screen.name}`}
                  onClick={() => {
                    setProblem(null);
                    setConfirming(null);
                    setRenaming({ id: screen.id, draft: screen.name });
                  }}
                >
                  Rename
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={`Duplicate ${screen.name}`}
                  onClick={() => report(store.duplicateScreen(screen.id))}
                >
                  Duplicate
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={`Delete ${screen.name}`}
                  disabled={screens.length <= 1}
                  title={screens.length <= 1 ? "The last screen can't be deleted" : undefined}
                  onClick={() => {
                    setProblem(null);
                    setConfirming(screen.id);
                  }}
                >
                  Delete
                </Button>
              </div>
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
