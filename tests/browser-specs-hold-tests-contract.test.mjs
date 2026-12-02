/**
 * Every browser spec file holds tests. Playwright says nothing about a spec
 * file that holds none (an edit that cuts a file to its imports goes
 * unnoticed: its tests gone and the run still green), so the spec files
 * under `tests/browser/` are compared with the files Playwright lists tests
 * of (`helpers/browser-listing.mjs`): in a plain run with the live agent
 * specs (`CELLUCID_LIVE_AGENTS=1`; listed as in CI, where they read no key)
 * and in the alone set. A test a helper declares for a spec file is that
 * file's, as Playwright holds it. Each spec file also ends as a whole file
 * does (a newline).
 */
// It lists the specs with Playwright, in child processes.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { listedBrowserTests } from './helpers/browser-listing.mjs';

const BROWSER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'browser');

/** Every spec file under `directory`, by its path from the specs' folder. */
function specFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return specFiles(full);
    return entry.name.endsWith('.spec.mjs') ? [path.relative(BROWSER, full)] : [];
  });
}

// Two listings of every spec, each a Playwright process: seconds each, more on a machine at work.
test('every browser spec file holds tests Playwright lists, and ends with a newline', { timeout: 300_000 }, async () => {
  const files = specFiles(BROWSER).sort();
  assert.ok(files.length > 50, 'the browser specs are found');
  const listed = (await Promise.all([listedBrowserTests('', { CELLUCID_LIVE_AGENTS: '1', CI: '1' }), listedBrowserTests('alone')])).flat();
  const holding = new Set(listed.map(run => path.normalize(run.file)));
  assert.deepEqual(files.filter(file => !holding.has(file)), [], 'spec files that hold no test');
  assert.deepEqual(files.filter(file => !readFileSync(path.join(BROWSER, file), 'utf8').endsWith('\n')), [], 'spec files that do not end with a newline (cut?)');
});
