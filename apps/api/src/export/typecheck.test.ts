import type { AnalyzeRequest, Diagnostic } from '@screen-compiler/shared';
import { describe, expect, it } from 'vitest';
import { fixtureRequest } from '../analyze/fixtureFiles.ts';
import { typecheck } from './typecheck.ts';

const SCREEN = 'src/screens/HomeScreen.tsx';

function check(
  content: string,
  request: AnalyzeRequest = fixtureRequest(),
  path: string = SCREEN,
): Diagnostic[] {
  return typecheck(request, { path, content });
}

describe('typecheck', () => {
  it('passes a screen whose props are right', () => {
    const diagnostics = check(`
import { Button } from '../components/Button';
export function HomeScreen() {
  return <Button label="Save" variant="danger" />;
}
`);
    expect(diagnostics).toEqual([]);
  });

  it('reports a required prop with no value as an error naming the prop, with 1-based positions', () => {
    const diagnostics = check(
      `import { Button } from '../components/Button';
export function HomeScreen() {
  return <Button />;
}
`,
    );
    expect(diagnostics).toHaveLength(1);
    const [diagnostic] = diagnostics;
    expect(diagnostic).toMatchObject({
      path: SCREEN,
      line: 3,
      column: 11,
      severity: 'error',
    });
    expect(diagnostic?.message).toContain("'label'");
  });

  it('reports a wrong value type', () => {
    const diagnostics = check(`import { Button } from '../components/Button';
export function HomeScreen() {
  return <Button label={3} />;
}
`);
    expect(diagnostics.map((d) => d.severity)).toEqual(['error']);
    expect(diagnostics[0]?.message).toMatch(/number/);
  });

  it('reports syntax errors', () => {
    const diagnostics = check('export function HomeScreen( {');
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(diagnostics.every((d) => d.path === SCREEN && d.severity === 'error')).toBe(true);
  });

  it('reports the screen file only, not errors in the uploaded files', () => {
    const request = fixtureRequest();
    request.files.push({
      kind: 'source',
      path: 'src/components/Bad.tsx',
      content: "export const bad: number = 'text';\n",
    });
    const diagnostics = check(
      `import { bad } from '../components/Bad';
export function HomeScreen() {
  return <p>{bad}</p>;
}
`,
      request,
    );
    expect(diagnostics).toEqual([]);
  });

  it('reports a missing import in the screen file', () => {
    const diagnostics = check(`import { Nope } from '../components/Nope';
export function HomeScreen() {
  return <Nope />;
}
`);
    expect(diagnostics.some((d) => d.message.includes("'../components/Nope'"))).toBe(true);
  });

  it('types a default import and a CSS module import', () => {
    const request = fixtureRequest();
    const diagnostics = check(
      `import Card from '../components/Card';
import styles from '../components/Card.module.css';
export function HomeScreen() {
  const name: string = styles.card;
  return <Card title={name}>x</Card>;
}
`,
      request,
    );
    expect(diagnostics).toEqual([]);
  });

  it('declares CSS side-effect imports, images and fonts', () => {
    const diagnostics = check(`import '../components/Button.css';
import avatar from '../components/assets/avatar.svg';
import font from '../components/assets/fixture-sans.woff2';
export function HomeScreen() {
  const urls: string[] = [avatar, font];
  return <p>{urls.join()}</p>;
}
`);
    expect(diagnostics).toEqual([]);
  });

  it('rejects a CSS module value that is not a string', () => {
    const diagnostics = check(`import styles from '../components/Card.module.css';
export function HomeScreen() {
  const n: number = styles.card;
  return <p>{n}</p>;
}
`);
    expect(diagnostics).toHaveLength(1);
  });

  it('types an outside package as any', () => {
    const diagnostics = check(`import { anything } from 'some-package';
import * as everything from '@scope/other/sub';
export function HomeScreen() {
  return <p>{anything(1, 2) + everything.x.y}</p>;
}
`);
    expect(diagnostics).toEqual([]);
  });

  it('resolves an import through an alias', () => {
    const diagnostics = check(`import { greet } from '@/components/lib/greet';
export function HomeScreen() {
  return <p>{greet('Ada')}</p>;
}
`);
    expect(diagnostics).toEqual([]);
  });

  it('builds paths from the project aliases: an alias to the wrong folder is a missing module', () => {
    const request = { ...fixtureRequest(), aliases: [{ prefix: '@/', target: 'elsewhere/' }] };
    const diagnostics = check(
      `import { greet } from '@/components/lib/greet';
export function HomeScreen() {
  return <p>{greet('Ada')}</p>;
}
`,
      request,
    );
    expect(diagnostics.length).toBeGreaterThan(0);
  });

  it('follows a different alias', () => {
    const request = {
      ...fixtureRequest(),
      aliases: [{ prefix: '~/', target: 'src/components/' }],
    };
    const diagnostics = check(
      `import { greet } from '~/lib/greet';
export function HomeScreen() {
  return <p>{greet('Ada')}</p>;
}
`,
      request,
    );
    expect(diagnostics).toEqual([]);
  });

  it('replaces an uploaded file at the screen path', () => {
    const request = fixtureRequest();
    request.files.push({
      kind: 'source',
      path: SCREEN,
      content: 'export const broken: number = "x";\n',
    });
    expect(check('export function HomeScreen() {\n  return <p />;\n}\n', request)).toEqual([]);
  });

  it('is not tricked by a reference directive to a real file', () => {
    const request = fixtureRequest();
    const diagnostics = check(
      `/// <reference path="/etc/passwd" />
export function HomeScreen() {
  return <p />;
}
`,
      request,
    );
    expect(diagnostics).toEqual([]);
  });
});
