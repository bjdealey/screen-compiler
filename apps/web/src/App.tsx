import { useState } from 'react';
import { PROJECT_FORMAT, PROJECT_VERSION, defaultSettings } from '@screen-compiler/shared';
import { EditorShell } from './editor/EditorShell.tsx';
import { createEditorStore } from './project/store.ts';

export function App() {
  const [store] = useState(() =>
    createEditorStore({
      format: PROJECT_FORMAT,
      version: PROJECT_VERSION,
      name: 'Untitled',
      settings: defaultSettings(),
      files: [],
      screens: [],
    }),
  );
  return <EditorShell store={store} />;
}
