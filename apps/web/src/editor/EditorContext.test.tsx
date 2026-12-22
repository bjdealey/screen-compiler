// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { ReadOnlyProvider, useReadOnly } from './EditorContext.tsx';

afterEach(cleanup);

function Probe() {
  return <p>{useReadOnly() ? 'read-only' : 'editable'}</p>;
}

test('panels are editable unless a provider says the tab is read-only', () => {
  const { rerender } = render(<Probe />);
  expect(screen.getByText('editable')).toBeTruthy();
  rerender(
    <ReadOnlyProvider readOnly>
      <Probe />
    </ReadOnlyProvider>,
  );
  expect(screen.getByText('read-only')).toBeTruthy();
});
