import {
  screenComponentName,
  screenFilePath,
  type AppPath,
  type ProjectSettings,
  type Screen,
} from '@screen-compiler/shared';
import { format } from 'prettier';
import { screenImports } from './imports.ts';
import { layoutToJsx } from './jsx.ts';

export interface ScreenFile {
  path: AppPath;
  componentName: string;
  /** Formatted with Prettier's default options; ends with a newline. */
  content: string;
}

/**
 * A screen as a `.tsx` file: its imports, then `export function <ScreenName>()` returning the
 * screen's layout, formatted with Prettier.
 */
export async function screenFile(settings: ProjectSettings, screen: Screen): Promise<ScreenFile> {
  const path = screenFilePath(settings, screen);
  const componentName = screenComponentName(screen.name);
  const { statements, nameOf } = screenImports(path, componentName, screen.root);
  const jsx = layoutToJsx(screen.root, nameOf);
  const source = `${statements.join('\n')}\n\nexport function ${componentName}() {\nreturn (${jsx});\n}\n`;
  const content = await format(source, { parser: 'typescript' });
  return { path, componentName, content };
}
