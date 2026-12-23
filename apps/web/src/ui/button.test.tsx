// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { Button } from './button.tsx';

afterEach(cleanup);

describe('Button', () => {
  test('is a plain button that never submits a form unless it is told to', () => {
    render(
      <>
        <Button>Save</Button>
        <Button type="submit">Send</Button>
      </>,
    );
    expect(screen.getByRole('button', { name: 'Save' }).getAttribute('type')).toBe('button');
    expect(screen.getByRole('button', { name: 'Send' }).getAttribute('type')).toBe('submit');
  });

  test('passes on its ref, its ARIA attributes and its clicks', () => {
    const onClick = vi.fn();
    const ref = { current: null as HTMLButtonElement | null };
    render(
      <Button ref={ref} aria-pressed onClick={onClick}>
        Zoom
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Zoom', pressed: true });
    fireEvent.click(button);
    expect(ref.current).toBe(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test('a disabled button ignores clicks', () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Delete
      </Button>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onClick).not.toHaveBeenCalled();
  });

  test('a class it is given replaces the one it conflicts with', () => {
    render(<Button className="px-9">Wide</Button>);
    const { classList } = screen.getByRole('button', { name: 'Wide' });
    expect(classList.contains('px-9')).toBe(true);
    expect([...classList].filter((c) => c.startsWith('px-'))).toEqual(['px-9']);
  });
});
