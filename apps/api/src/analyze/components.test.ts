import type { ComponentSpec, TextFile } from '@screen-compiler/shared';
import { describe, expect, it } from 'vitest';
import { findComponents } from './components.ts';
import { fixtureRequest } from './fixtureFiles.ts';

const DIR = 'src/components';

function summary(component: ComponentSpec): [string, string, string] {
  return [component.name, component.ref.file.replace(`${DIR}/`, ''), component.importKind];
}

function analyze(files: Record<string, string>) {
  const textFiles: TextFile[] = Object.entries(files).map(([path, content]) => ({
    kind: path.endsWith('.css') ? 'css' : 'source',
    path,
    content,
  }));
  return findComponents({ files: textFiles, assetPaths: [], aliases: [] });
}

describe('findComponents on fixtures/components', () => {
  const result = findComponents(fixtureRequest());

  it('finds every component, sorted by name then file', () => {
    expect(result.components.map(summary)).toEqual([
      ['Alpha', 'Multi.tsx', 'named'],
      ['Avatar', 'Avatar.tsx', 'named'],
      ['Banner', 'Banner.tsx', 'named'],
      ['Beta', 'Multi.tsx', 'named'],
      ['Broken', 'Broken.tsx', 'named'],
      ['Button', 'Button.tsx', 'named'],
      ['Card', 'Card.tsx', 'default'],
      ['Chart', 'Chart.tsx', 'named'],
      ['Counter', 'Counter.tsx', 'named'],
      ['Divider', 'Multi.tsx', 'named'],
      ['Frame', 'Slots.tsx', 'named'],
      ['Gamma', 'Multi.tsx', 'default'],
      ['Greeting', 'Greeting.tsx', 'named'],
      ['Heading', 'Heading.tsx', 'named'],
      ['Pill', 'Tag.tsx', 'named'],
      ['Profile', 'Profile.tsx', 'named'],
      ['RenderList', 'Slots.tsx', 'named'],
      ['Schedule', 'Schedule.tsx', 'named'],
      ['Stack', 'Slots.tsx', 'named'],
      ['Tag', 'Tag.tsx', 'named'],
      ['TypeOnly', 'TypeOnly.tsx', 'named'],
      ['Wrapper', 'Slots.tsx', 'named'],
    ]);
  });

  it('refs a default export as "default"', () => {
    const find = (name: string) => result.components.find((c) => c.name === name);
    expect(find('Card')?.ref).toEqual({ file: `${DIR}/Card.tsx`, exportName: 'default' });
    expect(find('Gamma')?.ref).toEqual({ file: `${DIR}/Multi.tsx`, exportName: 'default' });
    expect(find('Button')?.ref).toEqual({ file: `${DIR}/Button.tsx`, exportName: 'Button' });
  });

  it("uses each component's JSDoc as its description", () => {
    const description = (name: string) =>
      result.components.find((component) => component.name === name)?.description;
    expect(description('Button')).toBe('A plain button, styled by its own plain CSS file.');
    expect(description('Tag')).toBe('A small label, wrapped in `memo`.');
    expect(description('Divider')).toBe('A component that takes no props at all.');
    expect(description('Counter')).toBe('A counter that passes its ref to the outer element.');
  });

  it('ignores constants, plain functions, enums and helper files', () => {
    const names = result.components.map((component) => component.name);
    expect(names).not.toContain('NOT_A_COMPONENT');
    expect(names).not.toContain('notAComponent');
    expect(names).not.toContain('Status');
    expect(names).not.toContain('greet');
  });

  it('gives Broken a SOURCE_ERROR, Chart an UNRESOLVED_IMPORT, Schedule three REQUIRED_PROP_NEEDS_VALUE, and no other component a problem', () => {
    for (const component of result.components) {
      if (component.name === 'Schedule') {
        expect(
          component.problems.map((problem) => [
            problem.code,
            'prop' in problem ? problem.prop : undefined,
          ]),
        ).toEqual([
          ['REQUIRED_PROP_NEEDS_VALUE', 'status'],
          ['REQUIRED_PROP_NEEDS_VALUE', 'start'],
          ['REQUIRED_PROP_NEEDS_VALUE', 'window'],
        ]);
      } else if (component.name === 'Broken') {
        expect(component.problems.map((problem) => problem.code)).toEqual(['SOURCE_ERROR']);
      } else if (component.name === 'Chart') {
        expect(component.problems.map((problem) => problem.code)).toEqual(['UNRESOLVED_IMPORT']);
      } else {
        expect(component.problems).toEqual([]);
      }
    }
  });

  it('reports the syntax error as a 1-based diagnostic on the broken file', () => {
    expect(result.diagnostics.length).toBeGreaterThan(0);
    for (const diagnostic of result.diagnostics) {
      expect(diagnostic.path).toBe(`${DIR}/Broken.tsx`);
      expect(diagnostic.severity).toBe('error');
      expect(diagnostic.line).toBeGreaterThanOrEqual(1);
      expect(diagnostic.column).toBeGreaterThanOrEqual(1);
    }
    // `return <div>{text}</span>;` is line 3, and its `</span>` starts at column 23.
    expect(result.diagnostics[0]).toMatchObject({ line: 3, column: 23 });
  });
});

describe('findComponents on small inputs', () => {
  it("names a default export after the function, or else the file's base name", () => {
    const { components } = analyze({
      'src/a.tsx': 'export default function Named() { return <p />; }',
      'src/sign-in_card.tsx': 'export default () => <p />;',
      'src/b.tsx': 'const Local = () => <p />;\nexport default Local;',
      'src/c.tsx':
        "import { memo } from 'react';\nexport default memo(function Wrapped() { return <p />; });",
    });
    expect(components.map((component) => component.name)).toEqual([
      'Local',
      'Named',
      'SignInCard',
      'Wrapped',
    ]);
    expect(components.every((component) => component.importKind === 'default')).toBe(true);
  });

  it('finds a component exported through a list and skips lowercase ones', () => {
    const { components } = analyze({
      'src/a.tsx':
        'const Inner = () => <p />;\nconst inner = () => <p />;\nexport { Inner, inner };',
      'src/b.tsx':
        'export const lower = () => <p />;\nexport default function lowerDefault() { return <p />; }',
    });
    expect(components.map((component) => component.name)).toEqual(['Inner']);
  });

  it('does not list a re-export, only the file that declares the component', () => {
    const { components } = analyze({
      'src/a.tsx': 'export const A = () => <p />;',
      'src/index.ts': "export { A } from './a';\nexport * from './a';",
    });
    expect(components.map((component) => component.ref.file)).toEqual(['src/a.tsx']);
  });

  it('finds a component that returns JSX or null, and a typed FC', () => {
    const { components } = analyze({
      'src/a.tsx': `import type { FC } from 'react';
export function Maybe({ on }: { on: boolean }) { return on ? <p /> : null; }
export const Typed: FC = () => null;
export const notJsx = (): string => 'x';
export function Text(): string { return 'x'; }`,
    });
    expect(components.map((component) => component.name)).toEqual(['Maybe', 'Typed']);
  });

  it('falls back to the syntax for JSX when the types are not found', () => {
    const { components } = analyze({
      'src/a.tsx':
        'export const A = (x: any) => <p>{x}</p>;\nexport const B = (x: any) => x && <p />;',
    });
    expect(components.map((component) => component.name)).toEqual(['A', 'B']);
  });

  it('gives NO_PROPS_TYPE to a component whose props type cannot be read', () => {
    const { components } = analyze({
      'src/a.tsx': `import type { Missing } from 'not-uploaded';
export function Untyped(props) { return <p>{props.x}</p>; }
export function Anything(props: any) { return <p />; }
export function FromOutside(props: Missing) { return <p />; }
export function Fine(props: { x: string }) { return <p>{props.x}</p>; }
export function None() { return <p />; }`,
    });
    const codes = Object.fromEntries(
      components.map((component) => [component.name, component.problems.map((p) => p.code)]),
    );
    expect(codes).toEqual({
      Anything: ['NO_PROPS_TYPE'],
      Fine: [],
      FromOutside: ['NO_PROPS_TYPE'],
      None: [],
      Untyped: ['NO_PROPS_TYPE'],
    });
  });

  it('resolves relative, alias, image, font and CSS imports without errors', () => {
    const { components, diagnostics } = findComponents({
      files: [
        {
          kind: 'source',
          path: 'src/ui/Icon.tsx',
          content: `import logo from '../assets/logo.svg';
import font from '@/assets/f.woff2';
import './icon.css';
import styles from './icon.module.css';
import { helper } from '@/lib/helper';
import { other } from './missing';
import * as ReactDom from 'react-dom';
export function Icon() { return <img src={logo + font + styles.a + helper + String(other) + String(ReactDom)} />; }`,
        },
        { kind: 'source', path: 'src/lib/helper.ts', content: 'export const helper = "h";' },
        { kind: 'css', path: 'src/ui/icon.css', content: '.a{}' },
        { kind: 'css', path: 'src/ui/icon.module.css', content: '.a{}' },
      ],
      assetPaths: ['src/assets/logo.svg', 'src/assets/f.woff2'],
      aliases: [{ prefix: '@/', target: 'src/' }],
    });
    expect(components.map((component) => component.name)).toEqual(['Icon']);
    expect(diagnostics).toEqual([]);
  });

  it('keeps analyzing the other files when one has a syntax error', () => {
    const { components, diagnostics } = analyze({
      'src/bad.ts': 'export const = ;',
      'src/good.tsx': 'export const Good = () => <p />;',
    });
    expect(components.map((component) => component.name)).toEqual(['Good']);
    expect(diagnostics.map((diagnostic) => diagnostic.path)).toEqual(['src/bad.ts']);
  });

  it('finds nothing in a project with no components', () => {
    expect(analyze({ 'src/a.ts': 'export const x = 1;', 'src/s.css': '.a{}' })).toEqual({
      components: [],
      diagnostics: [],
    });
    expect(analyze({ 'src/types.d.ts': 'export interface A { x: string }' }).components).toEqual(
      [],
    );
  });
});
