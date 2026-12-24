import type { PathAlias, ProjectFile } from '@screen-compiler/shared';
import { describe, expect, it } from 'vitest';
import type { CossRegistry } from './registry.ts';
import { hasCossFile, mightNeedTheme, themePath } from './theme.ts';

const at: PathAlias[] = [{ prefix: '@/', target: 'src/' }];
const css = (path: string, content = ''): ProjectFile => ({ kind: 'css', path, content });
const source = (path: string, content = ''): ProjectFile => ({ kind: 'source', path, content });

describe('themePath', () => {
  it('is index.css where @/ points, then coss.css, then nothing', () => {
    expect(themePath({ files: [], aliases: at })).toBe('src/index.css');
    expect(themePath({ files: [], aliases: [{ prefix: '@/', target: '' }] })).toBe('index.css');
    expect(themePath({ files: [css('src/index.css')], aliases: at })).toBe('src/coss.css');
    const both = [css('src/index.css'), css('src/coss.css')];
    expect(themePath({ files: both, aliases: at })).toBeNull();
  });

  it.each([
    '@import "tailwindcss";',
    "@import 'tailwindcss' prefix(tw);",
    '@import url("tailwindcss");',
  ])('is nothing when a stylesheet has %s', (content) => {
    expect(themePath({ files: [css('app/main.css', content)], aliases: at })).toBeNull();
  });

  it('does not take a commented import for a Tailwind stylesheet', () => {
    const files = [css('a.css', '/* @import "tailwindcss"; */')];
    expect(themePath({ files, aliases: at })).toBe('src/index.css');
  });

  it('is nothing without an @/ alias', () => {
    expect(themePath({ files: [], aliases: [] })).toBeNull();
  });
});

describe('a project that already has coss files', () => {
  const registry: CossRegistry = {
    commit: 'c',
    theme: '',
    files: { 'ui/button.tsx': { content: 'button', imports: [] } },
  };
  const having = (file: ProjectFile) => {
    const project = { files: [file], aliases: at };
    return [mightNeedTheme(project), hasCossFile(project, registry)];
  };

  it('is told by the text of its ui files', () => {
    expect(having(source('src/components/ui/button.tsx', 'button'))).toEqual([true, true]);
    expect(having(source('src/components/ui/button.tsx', 'my own'))).toEqual([true, false]);
    expect(having(source('src/components/ui/constructor', 'x'))).toEqual([true, false]);
    expect(having(source('src/components/button.tsx', 'button'))).toEqual([false, false]);
  });
});
