// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { productName } from '@screen-compiler/shared';
import { App } from './App.tsx';

afterEach(cleanup);

test('shows the product name as the page heading and the document title', () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 500 })),
  );
  render(<App />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(productName);
  expect(document.title).toBe(productName);
  vi.unstubAllGlobals();
});

test('lays out the library, layers, canvas and inspector', () => {
  render(<App />);
  for (const name of ['Library', 'Layers', 'Canvas', 'Inspector']) {
    expect(screen.getByLabelText(name)).toBeTruthy();
  }
});
