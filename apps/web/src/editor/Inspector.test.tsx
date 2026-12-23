// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  type AnalyzeResponse,
  type ComponentSpec,
  type GroupNode,
  type InstanceNode,
  type PropSpec,
} from '@screen-compiler/shared';
import { createEditorStore, type EditorStore } from '../project/store.ts';
import { EditorStoreProvider } from './EditorContext.tsx';
import { Inspector } from './Inspector.tsx';

afterEach(cleanup);

const prop = (spec: Partial<PropSpec> & Pick<PropSpec, 'name' | 'kind'>): PropSpec => ({
  required: false,
  typeText: spec.kind,
  ...spec,
});

const card: ComponentSpec = {
  ref: { file: 'src/components/Card.tsx', exportName: 'Card' },
  name: 'Card',
  importKind: 'named',
  description: 'A card.',
  props: [
    prop({ name: 'title', kind: 'string', required: true, description: 'The heading.' }),
    prop({ name: 'badge', kind: 'node' }),
    prop({ name: 'count', kind: 'number', typeText: 'number' }),
    prop({ name: 'open', kind: 'boolean' }),
    prop({ name: 'size', kind: 'enum', options: ['sm', 'md', 'lg'], typeText: "'sm' | 'md'" }),
    prop({ name: 'level', kind: 'enum', options: [1, 2, 3] }),
    prop({ name: 'style', kind: 'json', typeText: '{ a: number }' }),
    prop({ name: 'icon', kind: 'element', typeText: 'ReactElement' }),
    prop({ name: 'onOpen', kind: 'function', typeText: '() => void' }),
    prop({ name: 'when', kind: 'unsupported', required: true, typeText: 'Date' }),
    prop({ name: 'must', kind: 'json', required: true, typeText: 'Thing' }),
  ],
  children: 'optional',
  problems: [
    { code: 'REQUIRED_PROP_NEEDS_VALUE', message: 'm', prop: 'when' },
    { code: 'REQUIRED_PROP_NEEDS_VALUE', message: 'm', prop: 'must' },
  ],
  unresolvedImports: [],
};

const analysis: AnalyzeResponse = {
  components: [card],
  modules: [],
  styles: [],
  diagnostics: [],
};

function setup() {
  let n = 0;
  const store = createEditorStore(
    {
      format: PROJECT_FORMAT,
      version: PROJECT_VERSION,
      name: 'T',
      settings: defaultSettings(),
      files: [],
      screens: [],
    },
    { newId: () => `id-${(n += 1)}` },
  );
  store.createScreen('Home');
  store.setAnalysis(analysis);
  render(
    <EditorStoreProvider store={store}>
      <Inspector />
    </EditorStoreProvider>,
  );
  return store;
}

function rootOf(store: EditorStore): GroupNode {
  const s = store.getState();
  return s.project.screens.find((x) => x.id === s.currentScreenId)!.root;
}

function placeCard(store: EditorStore) {
  let id = '';
  act(() => {
    const result = store.insertInstance(card, { kind: 'inside', parent: rootOf(store).id });
    if (!result.ok) throw new Error(result.error);
    id = result.id;
  });
  return id;
}

const instanceOf = (store: EditorStore, id: string) =>
  rootOf(store).children.find((c) => c.id === id) as InstanceNode;

const type = (label: string | RegExp, value: string) =>
  act(() => {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  });

describe('with nothing selected', () => {
  test('asks for a selection', () => {
    const store = setup();
    expect(screen.getByText(/select a component or group/i)).toBeTruthy();
    expect(screen.getByText(/pick a layer/i)).toBeTruthy();
    placeCard(store);
    act(() => store.select([]));
    expect(screen.queryByRole('heading')).toBeNull();
  });

  test('says how many nodes are selected when there are several', () => {
    const store = setup();
    const a = placeCard(store);
    const b = placeCard(store);
    act(() => store.select([a, b]));
    expect(screen.getByText(/2 nodes are selected/)).toBeTruthy();
  });
});

describe('an instance', () => {
  test('shows its component and one control per kind', () => {
    const store = setup();
    placeCard(store);
    expect(screen.getByRole('heading', { name: 'Card' })).toBeTruthy();
    expect(screen.getByText('A card.')).toBeTruthy();
    expect((screen.getByLabelText(/^title/) as HTMLInputElement).type).toBe('text');
    expect((screen.getByLabelText('badge') as HTMLInputElement).type).toBe('text');
    expect((screen.getByLabelText('count') as HTMLInputElement).type).toBe('number');
    expect(screen.getByRole('checkbox', { name: 'open' })).toBeTruthy();
    expect(screen.getByLabelText('size').tagName).toBe('SELECT');
    expect(screen.getByLabelText('style').tagName).toBe('TEXTAREA');
  });

  test('element, function and unsupported props get no control', () => {
    const store = setup();
    placeCard(store);
    for (const name of ['icon', 'onOpen', 'when']) {
      const row = document.querySelector(`[data-prop="${name}"]`) as HTMLElement;
      expect(row).toBeTruthy();
      expect(within(row).queryByRole('textbox')).toBeNull();
      expect(within(row).queryByRole('checkbox')).toBeNull();
      expect(within(row).queryByRole('combobox')).toBeNull();
      expect(within(row).queryByRole('spinbutton')).toBeNull();
      expect(within(row).queryByRole('button')).toBeNull();
    }
  });

  test('shows each prop type text and description', () => {
    const store = setup();
    placeCard(store);
    expect(screen.getByText('The heading.')).toBeTruthy();
    expect(screen.getByText("'sm' | 'md'")).toBeTruthy();
    expect(screen.getByText('Date')).toBeTruthy();
    expect(screen.getByText('() => void')).toBeTruthy();
  });

  test('flags a required prop that needs a value, until it has one', () => {
    const store = setup();
    const id = placeCard(store);
    const need = (name: string) =>
      within(document.querySelector(`[data-prop="${name}"]`) as HTMLElement).queryByText(
        'Needs a value',
      );
    expect(need('when')).toBeTruthy();
    expect(need('must')).toBeTruthy();
    expect(need('title')).toBeNull();
    type(/^must/, '{"a":1}');
    expect(need('must')).toBeNull();
    expect(need('when')).toBeTruthy();
    expect(instanceOf(store, id).props.must).toEqual({ kind: 'json', value: { a: 1 } });
  });
});

describe('editing props', () => {
  test('every keystroke in a text prop reaches the store at once', () => {
    const store = setup();
    const id = placeCard(store);
    for (const text of ['H', 'He', 'Hel', 'Hell', 'Hello']) {
      type(/^title/, text);
      expect(instanceOf(store, id).props.title).toEqual({ kind: 'string', value: text });
    }
    type('badge', 'New');
    expect(instanceOf(store, id).props.badge).toEqual({ kind: 'node', value: 'New' });
    expect((screen.getByLabelText('badge') as HTMLInputElement).value).toBe('New');
  });

  test('a number field commits numbers and keeps half-written text', () => {
    const store = setup();
    const id = placeCard(store);
    const field = screen.getByLabelText('count') as HTMLInputElement;
    type('count', '3');
    expect(instanceOf(store, id).props.count).toEqual({ kind: 'number', value: 3 });
    type('count', '3.5');
    expect(instanceOf(store, id).props.count).toEqual({ kind: 'number', value: 3.5 });
    expect(field.value).toBe('3.5');
    type('count', '');
    expect(instanceOf(store, id).props.count).toBeUndefined();
  });

  test('a required number that is emptied is refused, with a message', () => {
    const store = setup();
    const id = placeCard(store);
    act(() => {
      store.setProp(id, 'count', { kind: 'number', value: 2 });
    });
    // count is optional in the fixture, so make a required one by swapping the spec.
    act(() => {
      store.setAnalysis({
        ...analysis,
        components: [{ ...card, props: [prop({ name: 'count', kind: 'number', required: true })] }],
      });
    });
    type(/^count/, '');
    expect(instanceOf(store, id).props.count).toEqual({ kind: 'number', value: 2 });
    expect(screen.getByRole('alert').textContent).toMatch(/enter a number/i);
  });

  test('a checkbox sets a boolean', () => {
    const store = setup();
    const id = placeCard(store);
    act(() => {
      fireEvent.click(screen.getByRole('checkbox', { name: 'open' }));
    });
    expect(instanceOf(store, id).props.open).toEqual({ kind: 'boolean', value: true });
    act(() => {
      fireEvent.click(screen.getByRole('checkbox', { name: 'open' }));
    });
    expect(instanceOf(store, id).props.open).toEqual({ kind: 'boolean', value: false });
  });

  test('a select offers the enum options and sets a string or a number member', () => {
    const store = setup();
    const id = placeCard(store);
    const options = (name: string) =>
      [...(screen.getByLabelText(name) as HTMLSelectElement).options].map((o) => o.textContent);
    expect(options('size')).toEqual(['Not set', 'sm', 'md', 'lg']);
    type('size', '2');
    expect(instanceOf(store, id).props.size).toEqual({ kind: 'enum', value: 'lg' });
    type('level', '1');
    expect(instanceOf(store, id).props.level).toEqual({ kind: 'enum', value: 2 });
    type('size', '');
    expect(instanceOf(store, id).props.size).toBeUndefined();
  });

  test('the JSON editor refuses text that does not parse and keeps what was typed', () => {
    const store = setup();
    const id = placeCard(store);
    type('style', '{"a": 1}');
    expect(instanceOf(store, id).props.style).toEqual({ kind: 'json', value: { a: 1 } });
    type('style', '{"a": ');
    expect(instanceOf(store, id).props.style).toEqual({ kind: 'json', value: { a: 1 } });
    expect(screen.getByRole('alert').textContent).toMatch(/isn't valid json/i);
    expect((screen.getByLabelText('style') as HTMLTextAreaElement).value).toBe('{"a": ');
    const field = screen.getByLabelText('style');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    const error = document.getElementById(field.getAttribute('aria-describedby')!);
    expect(error).toBe(screen.getByRole('alert'));
    type('style', '[1, 2]');
    expect(instanceOf(store, id).props.style).toEqual({ kind: 'json', value: [1, 2] });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('an optional prop can be unset, and undo brings the control back in step', () => {
    const store = setup();
    const id = placeCard(store);
    expect(screen.queryByRole('button', { name: 'Unset title' })).toBeNull();
    type('badge', 'New');
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Unset badge' }));
    });
    expect(instanceOf(store, id).props.badge).toBeUndefined();
    expect((screen.getByLabelText('badge') as HTMLInputElement).value).toBe('');
    act(() => store.undo());
    expect((screen.getByLabelText('badge') as HTMLInputElement).value).toBe('New');
  });

  test('children can be set as text, or are reported when nodes are inside', () => {
    const store = setup();
    const id = placeCard(store);
    type('Children (text)', 'Hi');
    expect(instanceOf(store, id).children).toBe('Hi');
    type('Children (text)', '');
    expect(instanceOf(store, id).children).toEqual([]);
    act(() => {
      store.insertGroup({ kind: 'inside', parent: id });
      store.select([id]);
    });
    expect(screen.queryByLabelText('Children (text)')).toBeNull();
    expect(screen.getByText(/holds 1 node/i)).toBeTruthy();
  });

  test('a component with no children has no children field', () => {
    const store = setup();
    act(() => {
      store.setAnalysis({ ...analysis, components: [{ ...card, children: 'none' }] });
    });
    const result = store.insertInstance(
      { ...card, children: 'none' },
      { kind: 'inside', parent: rootOf(store).id },
    );
    expect(result.ok).toBe(true);
    expect(screen.queryByLabelText('Children (text)')).toBeNull();
  });

  test('any node can grow', () => {
    const store = setup();
    const id = placeCard(store);
    act(() => {
      fireEvent.click(screen.getByRole('checkbox', { name: 'Grow to fill the space' }));
    });
    expect(instanceOf(store, id).grow).toBe(true);
  });

  test('says so when the component is not in the files', () => {
    const store = setup();
    const id = placeCard(store);
    act(() => store.setAnalysis({ ...analysis, components: [] }));
    expect(screen.getByText(/isn't in the project's files/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Card' })).toBeTruthy();
    expect(screen.queryByLabelText(/^title/)).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Grow to fill the space' })).toBeTruthy();
    expect(instanceOf(store, id)).toBeTruthy();
  });
});

describe('a group', () => {
  function selectRootGroup() {
    const store = setup();
    act(() => store.select([rootOf(store).id]));
    return store;
  }

  test('shows direction, gap, padding, align, justify and wrap', () => {
    selectRootGroup();
    expect(screen.getByRole('heading', { name: 'Group' })).toBeTruthy();
    const options = (name: string) =>
      [...(screen.getByLabelText(name) as HTMLSelectElement).options].map((o) => o.value);
    expect(options('Direction')).toEqual(['row', 'column']);
    expect(options('Align')).toEqual(['start', 'center', 'end', 'stretch']);
    expect(options('Justify')).toEqual(['start', 'center', 'end', 'space-between']);
    expect((screen.getByLabelText('Gap (px)') as HTMLInputElement).type).toBe('number');
    expect((screen.getByLabelText('Padding (px)') as HTMLInputElement).type).toBe('number');
    expect(screen.getByRole('checkbox', { name: 'Wrap' })).toBeTruthy();
  });

  test('edits reach the store', () => {
    const store = selectRootGroup();
    type('Direction', 'row');
    type('Gap (px)', '12');
    type('Padding (px)', '256');
    type('Align', 'center');
    type('Justify', 'space-between');
    act(() => {
      fireEvent.click(screen.getByRole('checkbox', { name: 'Wrap' }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Grow to fill the space' }));
    });
    expect(rootOf(store)).toMatchObject({
      direction: 'row',
      gap: 12,
      padding: 256,
      align: 'center',
      justify: 'space-between',
      wrap: true,
      grow: true,
    });
  });

  test('padding and gap outside 0 to 256, or fractional, are refused with a message', () => {
    const store = selectRootGroup();
    type('Padding (px)', '8');
    for (const bad of ['257', '-1', '2.5']) {
      type('Padding (px)', bad);
      expect(rootOf(store).padding).toBe(8);
      expect(screen.getByRole('alert')).toBeTruthy();
    }
    type('Gap (px)', '');
    expect(rootOf(store).gap).toBe(0);
    type('Padding (px)', '0');
    expect(rootOf(store).padding).toBe(0);
  });

  test('moving the selection restarts the fields', () => {
    const store = selectRootGroup();
    type('Padding (px)', '999');
    expect(screen.getByRole('alert')).toBeTruthy();
    let child = '';
    act(() => {
      const result = store.insertGroup({ kind: 'inside', parent: rootOf(store).id });
      if (result.ok) child = result.id;
    });
    expect(child).not.toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByLabelText('Padding (px)') as HTMLInputElement).value).toBe('0');
  });
});
