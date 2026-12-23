// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  type GroupNode,
  type LayoutNode,
  type Project,
} from '@screen-compiler/shared';
import { createEditorStore, type EditorStore } from '../project/store.ts';
import { EditorStoreProvider } from './EditorContext.tsx';
import { Screens } from './Screens.tsx';

afterEach(cleanup);

const root = (id: string, children: LayoutNode[] = []): GroupNode => ({
  type: 'group',
  id,
  direction: 'column',
  gap: 0,
  padding: 0,
  align: 'stretch',
  justify: 'start',
  wrap: false,
  grow: false,
  children,
});

function setup(names: string[]): EditorStore {
  const project: Project = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: 'Test',
    settings: defaultSettings(),
    files: [],
    screens: names.map((name, i) => ({
      id: `s${i + 1}`,
      name,
      frame: { width: 390, height: 844 },
      root: root(`r${i + 1}`, [root(`c${i + 1}`)]),
    })),
  };
  let n = 0;
  const store = createEditorStore(project, { newId: () => `new${++n}` });
  render(
    <EditorStoreProvider store={store}>
      <Screens />
    </EditorStoreProvider>,
  );
  return store;
}

const names = (store: EditorStore) => store.getState().project.screens.map((s) => s.name);
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('list and switch', () => {
  test('lists the screens, marks the current one and switches on click', () => {
    const store = setup(['Home', 'Settings']);
    expect(screen.getByRole('button', { name: 'Home' }).getAttribute('aria-current')).toBe('true');
    click('Settings');
    expect(store.getState().currentScreenId).toBe('s2');
    expect(screen.getByRole('button', { name: 'Settings' }).getAttribute('aria-current')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: 'Home' }).getAttribute('aria-current')).toBeNull();
  });
});

test('a name that is cut short is whole in its title', () => {
  const long = 'A screen with a name much longer than the panel is wide';
  setup([long, 'Home']);
  expect(screen.getByRole('button', { name: long }).title).toBe(long);
});

describe('create', () => {
  test('adds a uniquely named phone-sized screen with an empty column root, and opens it', () => {
    const store = setup(['Screen 1', 'Screen 2']);
    click('New screen');
    const created = store.getState().project.screens[2]!;
    expect(created.name).toBe('Screen 3');
    expect(created.frame).toEqual({ width: 390, height: 844 });
    expect(created.root.direction).toBe('column');
    expect(created.root.children).toEqual([]);
    expect(store.getState().currentScreenId).toBe(created.id);
  });

  test('skips names whose PascalCase is taken', () => {
    const store = setup(['screen-1']);
    click('New screen');
    expect(names(store)).toEqual(['screen-1', 'Screen 2']);
  });

  test('works with no screens at all', () => {
    const store = setup([]);
    click('New screen');
    expect(names(store)).toEqual(['Screen 1']);
  });
});

describe('rename', () => {
  const startRename = (name: string) => click(`Rename ${name}`);

  test('renames on save', () => {
    const store = setup(['Home']);
    startRename('Home');
    fireEvent.change(screen.getByLabelText('New name for Home'), { target: { value: 'Start' } });
    click('Save');
    expect(names(store)).toEqual(['Start']);
    expect(screen.queryByLabelText('New name for Home')).toBeNull();
    expect(screen.getByRole('button', { name: 'Start' })).toBeTruthy();
  });

  test('refuses a name that matches another screen in PascalCase, and says why', () => {
    const store = setup(['Sign in', 'Home']);
    startRename('Home');
    fireEvent.change(screen.getByLabelText('New name for Home'), { target: { value: 'sign-in' } });
    click('Save');
    expect(names(store)).toEqual(['Sign in', 'Home']);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('"sign-in" and "Sign in" both export as SignInScreen');
    expect((screen.getByLabelText('New name for Home') as HTMLInputElement).value).toBe('sign-in');
  });

  test("refuses a name the schema's rules reject", () => {
    const store = setup(['Home']);
    startRename('Home');
    fireEvent.change(screen.getByLabelText('New name for Home'), { target: { value: '9 lives' } });
    click('Save');
    expect(names(store)).toEqual(['Home']);
    expect(screen.getByRole('alert').textContent).toContain('must start with a letter');
  });

  test('Escape and Cancel keep the old name and clear the message', () => {
    const store = setup(['Home']);
    startRename('Home');
    fireEvent.change(screen.getByLabelText('New name for Home'), { target: { value: '' } });
    click('Save');
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText('New name for Home'), { key: 'Escape' });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(names(store)).toEqual(['Home']);
    startRename('Home');
    click('Cancel');
    expect(screen.getByRole('button', { name: 'Home' })).toBeTruthy();
  });
});

describe('duplicate', () => {
  test('copies the tree under new node ids', () => {
    const store = setup(['Home']);
    click('Duplicate Home');
    const [original, copy] = store.getState().project.screens;
    expect(copy!.name).toBe('Home copy');
    expect(copy!.id).not.toBe(original!.id);
    expect(copy!.root.id).not.toBe(original!.root.id);
    expect(copy!.root.children).toHaveLength(1);
    expect(copy!.root.children[0]!.id).not.toBe(original!.root.children[0]!.id);
    expect(store.getState().currentScreenId).toBe(copy!.id);
  });
});

describe('delete', () => {
  test('asks first, and cancelling deletes nothing', () => {
    const store = setup(['Home', 'Settings']);
    click('Delete Home');
    expect(names(store)).toEqual(['Home', 'Settings']);
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain('Delete Home?');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(names(store)).toEqual(['Home', 'Settings']);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  test('deletes once confirmed, and undo brings it back', () => {
    const store = setup(['Home', 'Settings']);
    click('Delete Home');
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }),
    );
    expect(names(store)).toEqual(['Settings']);
    expect(store.getState().currentScreenId).toBe('s2');
    act(() => store.undo());
    expect(names(store)).toEqual(['Home', 'Settings']);
    expect(screen.getByRole('button', { name: 'Home' })).toBeTruthy();
  });

  test("can't delete the last screen", () => {
    const store = setup(['Home']);
    const button = screen.getByRole('button', { name: 'Delete Home' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(names(store)).toEqual(['Home']);
    expect(screen.getByText("The last screen can't be deleted.")).toBeTruthy();
  });
});
