/**
 * The browser tests as Playwright lists them from the configuration
 * (`playwright test --list`), in a child process: what a run of a set would
 * hold, read from Playwright itself rather than from the spec files' text.
 * A test belongs to the spec file whose top-level suite holds it (a test a
 * helper declares for a spec file is that file's).
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PLAYWRIGHT = createRequire(import.meta.url).resolve('@playwright/test/cli');

/**
 * Every test Playwright lists under `CELLUCID_BROWSER_SET=set` (unset when
 * empty) and neither `CELLUCID_CONTROL_WALK`, as `{project, file, title,
 * tags}`: its file relative to the specs' folder, its tags as the specs
 * declare them (with their `@`). `env` adds to the listing's environment
 * (`CELLUCID_LIVE_AGENTS=1` lists the live agent specs as well).
 *
 * Each listing has a folder of its own for the specs Playwright compiles:
 * listings made at once in one folder write the same files, which Windows
 * refuses (`EPERM`).
 *
 * @param {string} set
 * @param {Record<string, string>} [env]
 * @returns {Promise<Array<{project: string, file: string, title: string, tags: string[]}>>}
 */
export async function listedBrowserTests(set, env = {}) {
  const compiled = await mkdtemp(path.join(os.tmpdir(), 'cellucid-listing-'));
  try {
    return await listing(set, { PWTEST_CACHE_DIR: compiled, ...env });
  } finally {
    await rm(compiled, { recursive: true, force: true });
  }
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
