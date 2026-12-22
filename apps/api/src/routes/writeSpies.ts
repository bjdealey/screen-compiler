import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { vi } from 'vitest';

const CALLBACK_AND_SYNC = [
  'appendFile',
  'appendFileSync',
  'chmod',
  'chmodSync',
  'copyFile',
  'copyFileSync',
  'cp',
  'cpSync',
  'createWriteStream',
  'ftruncate',
  'ftruncateSync',
  'link',
  'linkSync',
  'mkdir',
  'mkdirSync',
  'mkdtemp',
  'mkdtempSync',
  'open',
  'openSync',
  'rename',
  'renameSync',
  'rm',
  'rmSync',
  'rmdir',
  'rmdirSync',
  'symlink',
  'symlinkSync',
  'truncate',
  'truncateSync',
  'unlink',
  'unlinkSync',
  'utimes',
  'utimesSync',
  'write',
  'writeFile',
  'writeFileSync',
  'writeSync',
  'writev',
  'writevSync',
] as const;
const PROMISES = [
  'appendFile',
  'chmod',
  'copyFile',
  'cp',
  'link',
  'mkdir',
  'mkdtemp',
  'open',
  'rename',
  'rm',
  'rmdir',
  'symlink',
  'truncate',
  'unlink',
  'utimes',
  'writeFile',
] as const;

/**
 * Spies on every node:fs function that writes, for the tests that prove a request writes
 * nothing. `called` names the ones used since. Restore with `vi.restoreAllMocks()` then
 * `syncBuiltinESMExports()`.
 */
export function spyOnWrites(): { called: () => string[] } {
  // The names are plain strings here: the two modules' own types are too much to spy through.
  type Writers = Record<string, () => unknown>;
  const spies: [string, { mock: { calls: unknown[][] } }][] = [
    ...CALLBACK_AND_SYNC.map((name): [string, ReturnType<typeof vi.spyOn>] => [
      name,
      vi.spyOn(fs as unknown as Writers, name),
    ]),
    ...PROMISES.map((name): [string, ReturnType<typeof vi.spyOn>] => [
      `promises.${name}`,
      vi.spyOn(fs.promises as unknown as Writers, name),
    ]),
  ];
  // So that `import { writeFileSync } from 'node:fs'` reaches the spies too.
  syncBuiltinESMExports();
  const called = () =>
    spies
      .filter(([name, spy]) => {
        const { calls } = spy.mock;
        // Opening to read isn't a write (Node's module loader does it).
        return /^(promises\.)?open(Sync)?$/.test(name)
          ? calls.some(([, flags]) => flags !== undefined && flags !== 'r' && flags !== 0)
          : calls.length > 0;
      })
      .map(([name]) => name);
  return { called };
}
