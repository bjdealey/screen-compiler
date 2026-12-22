import fs from 'node:fs';
import path from 'node:path';
import { screenSchema, type GroupNode, type Screen } from '@screen-compiler/shared';
import { describe, expect, it } from 'vitest';
import { parityOf } from './parityHarness.ts';

const SCREENS_DIR = path.resolve(import.meta.dirname, '../../../../fixtures/screens');

const screens: { file: string; screen: Screen }[] = fs
  .readdirSync(SCREENS_DIR)
  .filter((name) => name.endsWith('.json'))
  .sort()
  .map((file) => ({
    file,
    screen: screenSchema.parse(JSON.parse(fs.readFileSync(path.join(SCREENS_DIR, file), 'utf8'))),
  }));

/** The same screen with its root group's gap changed: what a different `groupStyle` would do. */
function withGap(screen: Screen, gap: number): Screen {
  return { ...screen, root: { ...screen.root, gap } satisfies GroupNode };
}

describe('markup parity: the compiled export renders what the clean preview renders', () => {
  it('has fixture screens to compare', () => {
    expect(screens.length).toBeGreaterThan(0);
  });

  it.each(screens)('$file', async ({ screen }) => {
    const { errors, preview, exported, exportSource } = await parityOf(screen);
    expect(errors, exportSource).toEqual([]);
    expect(exported.length).toBeGreaterThan(0);
    expect(exported).toBe(preview);
  });

  it('uses the CSS module class names from the analyzer on both sides', async () => {
    const cards = screens.find(({ file }) => file === 'cards.json');
    if (cards === undefined) throw new Error('no cards fixture screen');
    const { preview, exported } = await parityOf(cards.screen);
    // `[hash]_[local]`: the hash is lightningcss's, so only its shape is known here.
    expect(preview).toMatch(/class="[^"]*[A-Za-z0-9_-]+_card[^"]*"/);
    expect(exported).toBe(preview);
  });

  it('renders the outside package the same on both sides, not as a placeholder', async () => {
    const outside = screens.find(({ file }) => file === 'outside-package.json');
    if (outside === undefined) throw new Error('no outside-package fixture screen');
    const { errors, preview, exported } = await parityOf(outside.screen);
    expect(errors).toEqual([]);
    expect(preview).toContain('fx-chart');
    expect(exported).toBe(preview);
  });
});

describe('markup parity: a difference on one side is found', () => {
  const [first] = screens;
  if (first === undefined) throw new Error('no fixture screens');
  const { screen } = first;

  it('is equal before anything is changed', async () => {
    const result = await parityOf(screen);
    expect(result.exported).toBe(result.preview);
  });

  it('fails when the preview group style differs', async () => {
    const { preview, exported } = await parityOf(screen, {
      changePreview: (original) => withGap(original, original.root.gap + 1),
    });
    expect(preview).not.toBe(exported);
  });

  it('fails when the export group style differs', async () => {
    const gap = screen.root.gap;
    const { preview, exported, exportSource } = await parityOf(screen, {
      changeExport: (source) => source.replace(`gap: ${gap}`, `gap: ${gap + 1}`),
    });
    expect(exportSource).toContain(`gap: ${gap + 1}`);
    expect(preview).not.toBe(exported);
  });
});
