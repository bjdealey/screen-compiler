// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { Alert } from './alert.tsx';
import { Empty, EmptyDescription, EmptyTitle } from './empty.tsx';
import { Checkbox, Input, NativeSelect, Radio, Range, Textarea } from './fields.tsx';

afterEach(cleanup);

/** Every class in what was rendered. */
const classes = (container: Element): string[] =>
  [...container.querySelectorAll('*')].flatMap((element) => [...element.classList]);

describe('fields', () => {
  test('each control is found by its label, whether it wraps the control or names its id', () => {
    render(
      <>
        <label htmlFor="name">Name</label>
        <Input id="name" defaultValue="Ada" />
        <label>
          Notes <Textarea defaultValue="Hi" />
        </label>
        <label>
          Size
          <NativeSelect defaultValue="b">
            <option value="a">A</option>
            <option value="b">B</option>
          </NativeSelect>
        </label>
        <label>
          Auto <Radio name="mode" defaultChecked />
        </label>
        <Range aria-label="Zoom" min={10} max={100} defaultValue={50} />
      </>,
    );
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Ada');
    expect(screen.getByLabelText<HTMLTextAreaElement>(/Notes/).value).toBe('Hi');
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: /Size/ }).value).toBe('b');
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Auto' }).checked).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('slider', { name: 'Zoom' }).max).toBe('100');
  });

  test('a checkbox toggles from its label', () => {
    const onChange = vi.fn();
    function Grow() {
      const [on, setOn] = useState(false);
      return (
        <>
          <Checkbox
            id="grow"
            checked={on}
            onCheckedChange={(next) => {
              setOn(next);
              onChange(next);
            }}
          />
          <label htmlFor="grow">Grow</label>
        </>
      );
    }
    render(<Grow />);
    expect(screen.getByRole('checkbox', { name: 'Grow', checked: false })).toBeTruthy();
    fireEvent.click(screen.getByText('Grow'));
    expect(screen.getByRole('checkbox', { name: 'Grow', checked: true })).toBeTruthy();
    expect(onChange.mock.calls).toEqual([[true]]);
  });

  test('no focus, error or placeholder colour is translucent', () => {
    const { container } = render(
      <>
        <Input aria-invalid placeholder="Search" />
        <Textarea aria-invalid />
        <NativeSelect aria-invalid />
        <Checkbox aria-invalid aria-label="Grow" />
        <Radio />
        <Range />
      </>,
    );
    const all = classes(container);
    expect(all).toContain('has-aria-invalid:border-destructive');
    expect(all).toContain('focus-visible:ring-ring');
    expect(all).toContain('placeholder:text-muted-foreground');
    expect(
      all.filter((c) => /(?:ring-ring|-destructive|border-input|muted-foreground)\/\d/.test(c)),
    ).toEqual([]);
  });

  test('a search box keeps the browser’s clear button', () => {
    const { container } = render(<Input type="search" aria-label="Search" />);
    expect(screen.getByRole('searchbox', { name: 'Search' })).toBeTruthy();
    expect(classes(container).filter((c) => c.includes('search-cancel-button'))).toEqual([]);
  });
});

describe('messages', () => {
  test('an Alert interrupts unless it is given the status role', () => {
    render(
      <>
        <Alert variant="error">Too big</Alert>
        <Alert variant="warning" role="status">
          Not saved
        </Alert>
      </>,
    );
    expect(screen.getByRole('alert').textContent).toBe('Too big');
    expect(screen.getByRole('status').textContent).toBe('Not saved');
  });

  test('an empty state shows its title and what to do next', () => {
    render(
      <Empty>
        <EmptyTitle>No files.</EmptyTitle>
        <EmptyDescription>Upload some.</EmptyDescription>
      </Empty>,
    );
    expect(screen.getByText('No files.')).toBeTruthy();
    expect(screen.getByText('Upload some.')).toBeTruthy();
  });
});
