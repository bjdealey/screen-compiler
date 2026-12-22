import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './app.css';
import './components/styles/global.css';

// Renders one exported screen, picked by name: /?screen=CardsScreen. build.mjs writes the screens.
const screens = import.meta.glob<Record<string, unknown>>('./screens/*.tsx', { eager: true });

const name = new URLSearchParams(window.location.search).get('screen');
const exports = name === null ? undefined : screens[`./screens/${name}.tsx`];
const Screen = Object.values(exports ?? {}).find((value) => typeof value === 'function') as
  (() => ReactNode) | undefined;
const root = document.getElementById('root');

if (root === null) throw new Error('index.html has no #root');
createRoot(root).render(
  Screen === undefined ? <p data-missing-screen="">No screen named {name}</p> : <Screen />,
);
