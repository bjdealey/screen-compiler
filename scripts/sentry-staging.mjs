// @ts-check
// Records a develop build in Sentry, so errors from staging arrive with readable frames (#107).
// The sentry-staging job in ci.yml runs this on each push to develop. It:
// - builds the editor as Railway's staging build does: the same commit, `pnpm build`, and the two
//   variables Railway sets that scripts/release.ts compiles into the bundle. The same code gets
//   the same Sentry debug IDs, so the maps uploaded here are the maps of what staging serves;
// - creates the release named for the full commit SHA, unless it's there already;
// - uploads apps/web/dist's source maps to it, and records a deploy to staging.
//
// While sentry.config.json has no DSN or a setting is empty it only warns, and passes: a failed
// check would stop Railway deploying staging.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ENVIRONMENT = 'staging';
const SETTINGS = ['SENTRY_AUTH_TOKEN', 'SENTRY_ORG', 'SENTRY_PROJECT', 'SENTRY_URL'];
const FULL_SHA = /^[0-9a-f]{40}$/;

/**
 * @typedef {{ cwd?: string, env: NodeJS.ProcessEnv, quiet?: boolean }} RunOptions
 * @typedef {(command: string, options: RunOptions) => number} Run runs a command, returns its exit code
 */

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {string} dsn
 * @returns {string[]} what still has to be set before a build can be recorded
 */
export function missingSettings(env, dsn) {
  return [
    ...(dsn ? [] : ['a DSN in sentry.config.json']),
    ...SETTINGS.filter((name) => !env[name]),
  ];
}

/**
 * @param {{ env: NodeJS.ProcessEnv, dsn: string, run: Run, log: (line: string) => void }} options
 * @returns {number} the exit code
 */
export function recordStagingBuild({ env, dsn, run, log }) {
  const missing = missingSettings(env, dsn);
  if (missing.length > 0) {
    for (const name of missing) {
      log(`::warning::${name} isn't set for ${ENVIRONMENT}, so this step is skipped`);
    }
    return 0;
  }
  // The SHA goes into shell commands, so nothing else is let through.
  const sha = env.GITHUB_SHA ?? '';
  if (!FULL_SHA.test(sha)) {
    log('::error::GITHUB_SHA is not a full commit SHA');
    return 1;
  }

  const buildEnv = { ...env, RAILWAY_GIT_COMMIT_SHA: sha, RAILWAY_ENVIRONMENT_NAME: ENVIRONMENT };
  delete buildEnv.SENTRY_AUTH_TOKEN;

  /** @param {string} args */
  const sentry = (args, quiet = false) =>
    run(`pnpm exec sentry-cli ${args}`, { cwd: 'apps/web', env, quiet });

  const steps = [
    () => run('pnpm build', { env: buildEnv }),
    () => sentry(`release view ${sha}`, true) && sentry(`release create ${sha}`),
    () => sentry(`sourcemap upload dist --release ${sha}`),
    () => sentry(`release deploy ${sha} ${ENVIRONMENT}`),
  ];
  return steps.every((step) => step() === 0) ? 0 : 1;
}

/** @type {Run} */
function shell(command, { cwd, env, quiet }) {
  console.log(`sentry-staging › ${command}`);
  const stdio = quiet ? 'ignore' : 'inherit';
  return spawnSync(command, { cwd, env, stdio, shell: true }).status ?? 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { dsn } = JSON.parse(readFileSync('sentry.config.json', 'utf8'));
  process.exit(recordStagingBuild({ env: process.env, dsn, run: shell, log: console.log }));
}
