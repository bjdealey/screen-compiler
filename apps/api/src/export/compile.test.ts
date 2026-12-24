import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  defaultSettings,
  screenSchema,
  type LayoutNode,
  type Screen,
} from '@screen-compiler/shared';
import { describe, expect, it } from 'vitest';
import { cossFixture } from '../../../../fixtures/coss/fixture.ts';
import { findComponents } from '../analyze/components.ts';
import { fixtureRequest } from '../analyze/fixtureFiles.ts';
import { screenFile } from './screenFile.ts';
import { typecheck } from './typecheck.ts';

const SCREENS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../fixtures/screens',
);

const screens: { file: string; screen: Screen }[] = fs
  .readdirSync(SCREENS_DIR)
  .filter((name) => name.endsWith('.json'))
  .sort()
  .map((file) => ({
    file,
    screen: screenSchema.parse(JSON.parse(fs.readFileSync(path.join(SCREENS_DIR, file), 'utf8'))),
  }));

/**
 * The fixture components no screen can use. `Broken` has a syntax error and no usable props.
 * `Schedule` has required props (an enum, a `Date`, an object of `Date`s) that can't be written as
 * literals, so any screen that places it fails the type-check, as the spec intends.
 */
const NOT_EXPORTABLE = new Set(['Broken', 'Schedule']);

function usedComponents(node: LayoutNode, into: Set<string>): void {
  if (node.type === 'instance') into.add(`${node.component.file}#${node.component.exportName}`);
  if (Array.isArray(node.children)) {
    for (const child of node.children) usedComponents(child, into);
  }
}

describe('fixtures/screens', () => {
  it('has screens with unique ids and names', () => {
    expect(screens.length).toBeGreaterThan(0);
    expect(new Set(screens.map(({ screen }) => screen.id)).size).toBe(screens.length);
    expect(new Set(screens.map(({ screen }) => screen.name)).size).toBe(screens.length);
  });

  it('covers every fixture component that can be exported', () => {
    const used = new Set<string>();
    for (const { screen } of screens) usedComponents(screen.root, used);
    const expected = findComponents(fixtureRequest())
      .components.filter((component) => !NOT_EXPORTABLE.has(component.name))
      .map((component) => `${component.ref.file}#${component.ref.exportName}`);
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.filter((ref) => !used.has(ref))).toEqual([]);
  });

  it('includes the fixture that imports an outside package', () => {
    const used = new Set<string>();
    for (const { screen } of screens) usedComponents(screen.root, used);
    expect(used).toContain('src/components/Chart.tsx#Chart');
  });
});

describe('compile: every fixture screen exports with zero type errors', () => {
  const settings = defaultSettings();
  const request = fixtureRequest();

  it.each(screens)('$file', async ({ screen }) => {
    const exported = await screenFile(settings, screen);
    const diagnostics = typecheck(
      { ...request, aliases: settings.aliases },
      { path: exported.path, content: exported.content },
    );
    expect(diagnostics, exported.content).toEqual([]);
  });

  it('the coss screen', async () => {
    const { files, screen, settings: cossSettings } = cossFixture();
    const exported = await screenFile(cossSettings, screen);
    expect(
      typecheck(
        { files, assetPaths: [], aliases: cossSettings.aliases },
        { path: exported.path, content: exported.content },
      ),
      exported.content,
    ).toEqual([]);
  });

  it('reports the required props of a component that cannot be exported', async () => {
    const root = screens[0]?.screen.root;
    if (root === undefined) throw new Error('no fixture screens');
    const schedule = {
      type: 'instance',
      id: 'schedule',
      component: { file: 'src/components/Schedule.tsx', exportName: 'Schedule' },
      props: {},
      children: null,
      grow: false,
    } satisfies LayoutNode;
    const exported = await screenFile(settings, {
      id: 'schedule',
      name: 'Schedule',
      frame: { width: 390, height: 844 },
      root: { ...root, children: [schedule] },
    });
    const messages = typecheck(
      { ...request, aliases: settings.aliases },
      { path: exported.path, content: exported.content },
    ).map((diagnostic) => diagnostic.message);
    for (const prop of ['status', 'start', 'window']) {
      expect(messages.join('\n')).toMatch(new RegExp(`\\b${prop}\\b`));
    }
  });
});
