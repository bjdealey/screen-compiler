import {
  defaultSettings,
  type GroupNode,
  type InstanceNode,
  type LayoutNode,
  type Screen,
} from '@screen-compiler/shared';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { screenFile } from './screenFile.ts';

function group(children: LayoutNode[] = []): GroupNode {
  return {
    type: 'group',
    id: 'g',
    direction: 'column',
    gap: 0,
    padding: 0,
    align: 'start',
    justify: 'start',
    wrap: false,
    grow: false,
    children,
  };
}

function instance(file: string, exportName: string, children: InstanceNode['children'] = null) {
  return {
    type: 'instance',
    id: 'i',
    component: { file, exportName },
    props: {},
    children,
    grow: false,
  } satisfies InstanceNode;
}

function screen(name: string, children: LayoutNode[]): Screen {
  return { id: 's1', name, frame: { width: 390, height: 844 }, root: group(children) };
}

const settings = defaultSettings();

async function contentOf(name: string, children: LayoutNode[]): Promise<string> {
  return (await screenFile(settings, screen(name, children))).content;
}

describe('screenFile', () => {
  it('takes the path and component name from screenFilePath and screenComponentName', async () => {
    const file = await screenFile(settings, screen('sign in', []));
    expect(file.path).toBe('src/screens/SignInScreen.tsx');
    expect(file.componentName).toBe('SignInScreen');
    expect(file.content).toContain('export function SignInScreen() {');
  });

  it('honours the screens folder setting', async () => {
    const file = await screenFile(
      { ...settings, screensDir: 'app/views/' },
      screen('Home Screen', []),
    );
    expect(file.path).toBe('app/views/HomeScreen.tsx');
    expect(file.componentName).toBe('HomeScreen');
  });

  it('imports components by relative path without an extension', async () => {
    const content = await contentOf('Home', [
      instance('src/components/Button.tsx', 'Button'),
      instance('src/shared/ui/Card.tsx', 'Card'),
      instance('src/screens/parts/Header.tsx', 'Header'),
    ]);
    expect(content).toContain('import { Button } from "../components/Button";');
    expect(content).toContain('import { Card } from "../shared/ui/Card";');
    expect(content).toContain('import { Header } from "./parts/Header";');
  });

  it('imports a default export as a default import', async () => {
    const content = await contentOf('Home', [instance('src/components/Avatar.tsx', 'default')]);
    expect(content).toContain('import Avatar from "../components/Avatar";');
    expect(content).toContain('<Avatar />');
  });

  it('names a default export after its folder for an index file', async () => {
    const content = await contentOf('Home', [
      instance('src/components/user-menu/index.tsx', 'default'),
    ]);
    expect(content).toContain('import UserMenu from "../components/user-menu/index";');
    expect(content).toContain('<UserMenu />');
  });

  it('imports a file once, merging its default and named exports', async () => {
    const content = await contentOf('Home', [
      instance('src/components/Tabs.tsx', 'default'),
      instance('src/components/Tabs.tsx', 'Tab'),
      instance('src/components/Tabs.tsx', 'Tab'),
    ]);
    expect(content.match(/^import /gm)).toHaveLength(1);
    expect(content).toContain('import Tabs, { Tab } from "../components/Tabs";');
  });

  it('gives components with the same name distinct aliases', async () => {
    const content = await contentOf('Home', [
      instance('src/components/Card.tsx', 'Card'),
      instance('src/other/Card.tsx', 'Card'),
      instance('src/third/Card.tsx', 'Card'),
    ]);
    expect(content).toContain('import { Card } from "../components/Card";');
    expect(content).toContain('import { Card as Card2 } from "../other/Card";');
    expect(content).toContain('import { Card as Card3 } from "../third/Card";');
    expect(content).toContain('<Card />');
    expect(content).toContain('<Card2 />');
    expect(content).toContain('<Card3 />');
  });

  it('aliases a default export that clashes with a named one', async () => {
    const content = await contentOf('Home', [
      instance('src/components/Card.tsx', 'Card'),
      instance('src/other/Card.tsx', 'default'),
    ]);
    expect(content).toContain('import { Card } from "../components/Card";');
    expect(content).toContain('import Card2 from "../other/Card";');
  });

  it('aliases a component named like the screen', async () => {
    const content = await contentOf('Home', [
      instance('src/components/HomeScreen.tsx', 'HomeScreen'),
    ]);
    expect(content).toContain(
      'import { HomeScreen as HomeScreen2 } from "../components/HomeScreen";',
    );
    expect(content).toContain('export function HomeScreen() {');
    expect(content).toContain('<HomeScreen2 />');
  });

  it('writes a lowercase export under an uppercase alias so JSX treats it as a component', async () => {
    const content = await contentOf('Home', [instance('src/components/button.tsx', 'button')]);
    expect(content).toContain('import { button as Button } from "../components/button";');
    expect(content).toContain('<Button />');
  });

  it('uses the same name for nested uses of a component', async () => {
    const content = await contentOf('Home', [
      instance('src/components/Card.tsx', 'Card', [instance('src/components/Card.tsx', 'Card')]),
    ]);
    expect(content).toContain('<Card>');
    expect(content).toContain('<Card />');
    expect(content.match(/^import /gm)).toHaveLength(1);
  });

  it('formats with prettier defaults and ends with a newline', async () => {
    const content = await contentOf('Home', [instance('src/components/Button.tsx', 'Button')]);
    expect(content.endsWith('\n')).toBe(true);
    expect(content.endsWith('\n\n')).toBe(false);
    expect(content).toBe(
      [
        'import { Button } from "../components/Button";',
        '',
        'export function HomeScreen() {',
        '  return (',
        '    <div',
        '      style={{',
        '        display: "flex",',
        '        flexDirection: "column",',
        '        gap: 0,',
        '        padding: 0,',
        '        alignItems: "flex-start",',
        '        justifyContent: "flex-start",',
        '        flexWrap: "nowrap",',
        '      }}',
        '    >',
        '      <Button />',
        '    </div>',
        '  );',
        '}',
        '',
      ].join('\n'),
    );
  });

  it('produces a file with no syntax errors', async () => {
    const content = await contentOf('Home', [
      instance('src/components/Card.tsx', 'Card', 'a "quoted" <text>'),
      instance('src/other/Card.tsx', 'default'),
    ]);
    const { diagnostics } = ts.transpileModule(content, {
      reportDiagnostics: true,
      fileName: 'HomeScreen.tsx',
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX },
    });
    expect(diagnostics).toEqual([]);
  });

  it('writes a screen without components', async () => {
    const content = await contentOf('Empty', []);
    expect(content).not.toContain('import');
    expect(content).toContain('export function EmptyScreen() {');
  });
});
