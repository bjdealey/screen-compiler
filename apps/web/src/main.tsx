import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { EditorErrorBoundary } from './editor/EditorErrorBoundary.tsx';
import { createPersistence } from './project/persistence.ts';
import { initSentry } from './sentry.ts';
import './ui/theme.css';

initSentry();

// Made once here, outside React, so the editing lock is taken once however often React renders.
const persistence = createPersistence({ release: __RELEASE__ });

const root = document.getElementById('root');
if (!root) throw new Error('index.html has no #root element');
createRoot(root).render(
  <StrictMode>
    <EditorErrorBoundary>
      <App persistence={persistence} />
    </EditorErrorBoundary>
  </StrictMode>,
);
