/**
 * `npm run test:browser:smoke -- [--project=<engine>] [Playwright arguments]`:
 * the smoke specs (`scripts/test-suites.mjs`) in the engines named, or in
 * every engine one after another. It sets `CELLUCID_BROWSER_SET=smoke`, which
 * `playwright.config.mjs` reads, and starts Playwright with the arguments it
 * was given: a script, so that the variable is set the same way on every
 * system.
 *
 * `npm run test:browser:smoke:other` (`--served-the-other-way`, first) runs
 * them with the application served the way this run would not be: without
 * the isolation headers where a run is served under them, under them where
 * it is not (`CELLUCID_BROWSER_TEST_ISOLATED`, `scripts/browser-test-ports.mjs`,
 * which alone decides how a run that says nothing is served). The full suite
 * holds one way; this holds that the app still starts, opens, analyzes and
 * exports the other way.
 */

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { BROWSER_TEST_ISOLATED_VARIABLE, resolveBrowserTestPorts } from './browser-test-ports.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const playwright = path.join(path.dirname(createRequire(import.meta.url).resolve('@playwright/test/package.json')), 'cli.js');

const OTHER_WAY = '--served-the-other-way';
const otherWay = process.argv[2] === OTHER_WAY;
const playwrightArguments = process.argv.slice(otherWay ? 3 : 2);

const child = spawn(process.execPath, [playwright, 'test', ...playwrightArguments], {
  cwd: ROOT,
  stdio: 'inherit',
  env: {
    ...process.env,
    CELLUCID_BROWSER_SET: 'smoke',
    ...(otherWay ? { [BROWSER_TEST_ISOLATED_VARIABLE]: resolveBrowserTestPorts().isolated ? '0' : '1' } : {}),
  },
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(signal, () => child.kill(signal));
}
child.on('close', (code, signal) => {
  process.exitCode = signal === null ? code : 1;
});
