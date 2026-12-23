import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './app.css';

// Renders the coss fixture's exported screen. build.mjs writes everything here but this file and app.css.
const [exports] = Object.values(
  import.meta.glob<Record<string, () => ReactNode>>('./screens/*.tsx', { eager: true }),
);
const [Screen] = Object.values(exports ?? {});
const root = document.getElementById('root');

if (root === null || Screen === undefined) throw new Error('there is no screen to show');
createRoot(root).render(<Screen />);
