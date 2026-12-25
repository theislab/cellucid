#!/usr/bin/env node

/**
 * `npm run test:browser -- [Playwright arguments]`: `playwright test` with
 * those arguments. Where the workflow asks for second tries
 * (`scripts/lib/second-tries.mjs`), a test that failed is run again alone, and
 * the command fails only for one that failed every time
 * (`scripts/lib/browser-runs.mjs`); `--global-timeout` then bounds all the
 * runs together. Everywhere else it is Playwright and nothing more.
 */

import { fileURLToPath } from 'node:url';

import { ContractError } from '../assets/js/utils/errors.js';
import { openBrowserRuns } from './lib/browser-runs.mjs';
import { wasStarted } from './lib/started.mjs';
import { PLAYWRIGHT_CLI, onFreeBrowserPorts } from './run-browser-shard-bounded.mjs';

const REPOSITORY_ROOT = fileURLToPath(new URL('../', import.meta.url));
const TIME_LIMIT = '--global-timeout';

/**
 * Playwright's `--global-timeout` taken out of its arguments, in either form
 * its command line reads (`--global-timeout=1000`, `--global-timeout 1000`).
 *
 * @param {ReadonlyArray<string>} arguments_
 * @returns {{ rest: string[], timeLimitMs: number | null }} null: no limit, which Playwright also says as 0
 */
export function takeTimeLimit(arguments_) {
  const rest = [];
  let timeLimitMs = null;
  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index];
    let value;
    if (argument === TIME_LIMIT) value = arguments_[index += 1];
    else if (argument.startsWith(`${TIME_LIMIT}=`)) value = argument.slice(TIME_LIMIT.length + 1);
    else {
      rest.push(argument);
      continue;
    }
    if (!/^\d+$/.test(value ?? '')) throw new ContractError('browser-time-limit-form', `${TIME_LIMIT} must be a whole number of milliseconds, not "${value ?? ''}".`);
    timeLimitMs = Number(value) || null;
  }
  return { rest, timeLimitMs };
}

/**
 * Run the browser tests Playwright's `arguments_` select, and set this
 * process's exit code to what they came to.
 *
 * @param {ReadonlyArray<string>} arguments_
 * @param {Record<string, string | undefined>} environment
 */
export async function runBrowserTests(arguments_, environment) {
  const { rest, timeLimitMs } = takeTimeLimit(arguments_);
  const runs = openBrowserRuns({
    root: REPOSITORY_ROOT,
    playwright: PLAYWRIGHT_CLI,
    environment,
    timeLimitMs,
    onFreePorts: onFreeBrowserPorts,
  });
  await runs.run({ name: 'the selected browser tests', arguments: rest, environment });
  await runs.tryAgain();
  const failures = runs.failures();
  if (failures.length === 0) return;
  console.error(`${failures.length} failure(s):\n${failures.map(failure => `  - ${failure}`).join('\n')}`);
  process.exitCode = 1;
}

if (wasStarted(import.meta)) await runBrowserTests(process.argv.slice(2), process.env);
