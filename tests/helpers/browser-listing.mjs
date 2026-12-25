/**
 * The browser tests as Playwright lists them from the configuration
 * (`playwright test --list`), in a child process: what a run of a set would
 * hold, read from Playwright itself rather than from the spec files' text.
 * A test belongs to the spec file whose top-level suite holds it (a test a
 * helper declares for a spec file is that file's).
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PLAYWRIGHT = createRequire(import.meta.url).resolve('@playwright/test/cli');

/** Each listing asked for in this process, by what was asked. @type {Map<string, Promise<Array<Listed>>>} */
const listings = new Map();
/** The folder of the specs as Playwright compiled them, which every listing of this process reads. @type {string|null} */
let compiled = null;
/** The end of the listing under way. */
let last = Promise.resolve();

/**
 * Every test Playwright lists under `CELLUCID_BROWSER_SET=set` (unset when
 * empty) and neither `CELLUCID_CONTROL_WALK`, as `{project, file, title,
 * tags}`: its file relative to the specs' folder, its tags as the specs
 * declare them (with their `@`). `env` adds to the listing's environment
 * (`CELLUCID_LIVE_AGENTS=1` lists the live agent specs as well).
 *
 * A listing asked for twice is made once. The first one compiles every spec,
 * which is most of its work, into a folder the next ones read; so they are
 * made one after another, and a test that needs a listing belongs in the file
 * that holds the others (`tests/browser-listings-contract.test.mjs`).
 *
 * @typedef {{project: string, file: string, title: string, tags: string[]}} Listed
 * @param {string} set
 * @param {Record<string, string>} [env]
 * @returns {Promise<Array<Listed>>}
 */
export function listedBrowserTests(set, env = {}) {
  const asked = JSON.stringify([set, Object.entries(env).sort()]);
  let listed = listings.get(asked);
  if (listed === undefined) {
    if (compiled === null) {
      const folder = mkdtempSync(path.join(os.tmpdir(), 'cellucid-listing-'));
      process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
      compiled = folder;
    }
    const from = { PWTEST_CACHE_DIR: compiled, ...env };
    listed = last.then(() => listing(set, from));
    last = listed.then(() => {}, () => {});
    listings.set(asked, listed);
  }
  return listed;
}

/** One listing (`listedBrowserTests`). */
function listing(set, env) {
  const { CELLUCID_BROWSER_SET: _set, CELLUCID_CONTROL_WALK: _walk, CELLUCID_LIVE_AGENTS: _live, NODE_TEST_CONTEXT: _part, ...inherited } = process.env;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [PLAYWRIGHT, 'test', '--list', '--reporter=json'], {
      cwd: ROOT,
      env: { ...inherited, FORCE_COLOR: '0', ...(set === '' ? {} : { CELLUCID_BROWSER_SET: set }), ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0) {
        reject(new Error(`playwright --list (CELLUCID_BROWSER_SET=${set}) exited ${code}: ${stderr}${stdout.slice(-4000)}`));
        return;
      }
      const tests = [];
      const walk = (suite, file) => {
        for (const spec of suite.specs ?? []) {
          for (const run of spec.tests) tests.push({ project: run.projectName, file, title: spec.title, tags: spec.tags.map(tag => `@${tag}`) });
        }
        for (const child of suite.suites ?? []) walk(child, file);
      };
      for (const suite of JSON.parse(stdout).suites) walk(suite, suite.file);
      resolve(tests);
    });
  });
}
