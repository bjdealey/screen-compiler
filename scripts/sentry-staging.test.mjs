import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { missingSettings, recordStagingBuild } from './sentry-staging.mjs';

const SHA = '0123456789abcdef0123456789abcdef01234567';
const DSN = 'https://key@o1.ingest.de.sentry.io/1';

const env = {
  GITHUB_SHA: SHA,
  SENTRY_AUTH_TOKEN: 'token',
  SENTRY_ORG: 'org',
  SENTRY_PROJECT: 'project',
  SENTRY_URL: 'https://de.sentry.io',
};

/** Runs the script with commands recorded, not run. `failing` commands exit 1. */
function record({ overrides = {}, dsn = DSN, failing = [] } = {}) {
  const calls = [];
  const lines = [];
  const status = recordStagingBuild({
    env: { ...env, ...overrides },
    dsn,
    log: (line) => lines.push(line),
    run: (command, options) => {
      calls.push({ command, ...options });
      return failing.some((part) => command.includes(part)) ? 1 : 0;
    },
  });
  return { status, calls, lines, commands: calls.map((call) => call.command) };
}

const sentry = (args) => `pnpm exec sentry-cli ${args}`;

describe('missingSettings', () => {
  test('is empty when the DSN and every setting are there', () => {
    expect(missingSettings(env, DSN)).toEqual([]);
  });

  test.each(['SENTRY_AUTH_TOKEN', 'SENTRY_ORG', 'SENTRY_PROJECT', 'SENTRY_URL'])(
    'names %s when it is empty, as an unset secret or variable is in a workflow',
    (name) => {
      expect(missingSettings({ ...env, [name]: '' }, DSN)).toEqual([name]);
    },
  );

  test('names the DSN when sentry.config.json has none', () => {
    expect(missingSettings(env, '')).toEqual(['a DSN in sentry.config.json']);
  });
});

describe('recordStagingBuild', () => {
  test('warns and passes, running nothing, while the token is not set', () => {
    const result = record({ overrides: { SENTRY_AUTH_TOKEN: '' } });
    expect(result.status).toBe(0);
    expect(result.commands).toEqual([]);
    expect(result.lines).toEqual([
      "::warning::SENTRY_AUTH_TOKEN isn't set for staging, so this step is skipped",
    ]);
  });

  test('warns and passes, running nothing, while there is no DSN', () => {
    const result = record({ dsn: '' });
    expect(result.status).toBe(0);
    expect(result.commands).toEqual([]);
    expect(result.lines[0]).toMatch(/^::warning::.*DSN.*skipped$/);
  });

  test('builds, then uploads the maps to the release for the SHA and records the deploy', () => {
    const result = record();
    expect(result.status).toBe(0);
    expect(result.commands).toEqual([
      'pnpm build',
      sentry(`release view ${SHA}`),
      sentry(`sourcemap upload dist --release ${SHA}`),
      sentry(`release deploy ${SHA} staging`),
    ]);
    for (const call of result.calls.slice(1)) expect(call.cwd).toBe('apps/web');
  });

  test("builds what Railway's staging build does, without the token", () => {
    const [build] = record().calls;
    expect(build.env.RAILWAY_GIT_COMMIT_SHA).toBe(SHA);
    expect(build.env.RAILWAY_ENVIRONMENT_NAME).toBe('staging');
    expect(build.env).not.toHaveProperty('SENTRY_AUTH_TOKEN');
  });

  test('creates the release when it does not exist yet', () => {
    const { status, commands } = record({ failing: ['release view'] });
    expect(status).toBe(0);
    expect(commands.slice(1, 3)).toEqual([
      sentry(`release view ${SHA}`),
      sentry(`release create ${SHA}`),
    ]);
    expect(commands).toHaveLength(5);
  });

  test.each(['pnpm build', 'release create', 'sourcemap upload', 'release deploy'])(
    'fails and stops there when "%s" fails',
    (part) => {
      const { status, commands } = record({ failing: ['release view', part] });
      expect(status).toBe(1);
      expect(commands.at(-1)).toContain(part);
    },
  );

  test('refuses a commit that is not a full SHA', () => {
    const { status, commands } = record({ overrides: { GITHUB_SHA: 'main; echo x' } });
    expect(status).toBe(1);
    expect(commands).toEqual([]);
  });
});

describe('the sentry-staging job in ci.yml', () => {
  const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const job = workflow.replace(/\r\n/g, '\n').split('\n  sentry-staging:\n')[1] ?? '';

  test('runs after the checks, on pushes to develop only', () => {
    expect(job).toContain('needs: ci\n');
    expect(job).toContain(
      "if: github.event_name == 'push' && github.ref == 'refs/heads/develop'\n",
    );
    expect(job).toContain('run: node scripts/sentry-staging.mjs\n');
  });

  test('passes the token as a secret and the rest as variables', () => {
    expect(job).toContain('SENTRY_AUTH_TOKEN: ${{ secrets.SENTRY_AUTH_TOKEN }}');
    for (const name of ['SENTRY_ORG', 'SENTRY_PROJECT', 'SENTRY_URL']) {
      expect(job).toContain(`${name}: \${{ vars.${name} }}`);
    }
  });
});
