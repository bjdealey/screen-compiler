// @ts-check
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { assertPinned, COMMIT, cossImports, siteImports, themeOf } from './vendor-coss.mjs';

// What the script wrote for the pinned commit. Update it when the script runs again, never by hand
// for an edited copy.
const DIGEST = 'a67b00b6c3b22ce74934362619a787aec8d7b2f75e8bafeaa7004fb23756fe77';

test('the committed copy is as the script wrote it', () => {
  const copy = readFileSync(new URL('../apps/web/src/coss/registry.json', import.meta.url));
  expect(createHash('sha256').update(copy).digest('hex')).toBe(DIGEST);
});

test('only a clean checkout of the pinned commit is taken', () => {
  expect(() => assertPinned(COMMIT, '')).not.toThrow();
  expect(() => assertPinned('0'.repeat(40), '')).toThrow(COMMIT);
  expect(() => assertPinned(COMMIT, ' M ui/button.tsx')).toThrow('local changes');
});

test('the copy lists what each of its files imports', () => {
  const url = new URL('../apps/web/src/coss/registry.json', import.meta.url);
  const { commit, files } = JSON.parse(readFileSync(url, 'utf8'));
  expect(commit).toBe(COMMIT);
  const keys = new Set(Object.keys(files));
  for (const key of keys) {
    expect(files[key].imports, key).toEqual(cossImports(key, files[key].content, keys));
  }
});

test("siteImports rewrites the paths of coss's own repo", () => {
  expect(
    siteImports(
      '"@/registry/default/ui/a" "@/registry/default/lib/b" "@/registry/default/hooks/c"',
    ),
  ).toBe('"@/components/ui/a" "@/lib/b" "@/hooks/c"');
});

describe('cossImports', () => {
  const keys = new Set(['ui/a.tsx', 'lib/b.ts']);

  test('lists alias and relative imports once, and no packages', () => {
    const source = `import x from "react";
import type { A } from "@/components/ui/a";
import { b } from "./b";
export * from "./b";`;
    expect(cossImports('lib/c.ts', source, keys)).toEqual(['lib/b.ts', 'ui/a.tsx']);
  });

  test('refuses a coss file that is not in the copy', () => {
    expect(() => cossImports('lib/c.ts', 'import z from "@/lib/z"', keys)).toThrow('@/lib/z');
  });
});

describe('themeOf', () => {
  const css = `@import "tailwindcss";
@source "../**/*.tsx";

@custom-variant fixed (&:is(.x *));

@theme inline {
  --font-sans: var(--font-sans);
  --font-heading: var(--font-sans);
}

@layer base {
  * {
    color: red;
  }
}

@utility container {
}
.docs {
}
`;

  test("keeps the tokens and the base layer, and drops what is the site's own", () => {
    expect(themeOf(css)).toBe(`@import "tailwindcss";

@theme inline {
  --font-heading: var(--font-sans);
}

@layer base {
  body {
    @apply bg-background text-foreground;
  }

  * {
    color: red;
  }
}
`);
  });

  test('refuses a stylesheet that has changed shape', () => {
    expect(() => themeOf('@import "tailwindcss";')).toThrow('container utility');
    expect(() => themeOf('@utility container {}')).toThrow('base layer');
  });
});
