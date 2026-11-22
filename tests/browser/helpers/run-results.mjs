/**
 * Where a browser run keeps what its tests leave (`playwright.config.mjs`
 * `outputDir`): `test-results/<port>/<run>/`, one folder a run, so a failed
 * run's evidence outlives the next run in the same slot. Playwright empties
 * a run's output folder when the run starts; keyed by port alone, the next
 * run in a slot emptied the failure of the one before before anyone read it.
 *
 * `<run>` is named once, by the process that loads the config first (the
 * runner), and handed to its workers in the environment they inherit
 * (`CELLUCID_BROWSER_TEST_RUN`): every process of a run writes to the same
 * folder. The name starts with the time it began, so the runs of a slot list
 * in the order they ran.
 *
 * When a run starts (`globalSetup`, this module's default export), what the
 * earlier runs of its slot left is cleared but their evidence: a folder that
 * holds what Playwright writes of a failure (its screenshot, error context or
 * trace, `FAILURE_EVIDENCE`) is kept whole, and everything else goes (the
 * passing tests' outputs, WebKit's persistent profiles, a run left empty), so
 * the slot holds the failures still to be read and nothing more. A failure's
 * folder is removed by hand once it has been read.
 *
 * @module tests/browser/helpers/run-results
 */
import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';

const RUN_VARIABLE = 'CELLUCID_BROWSER_TEST_RUN';

/** What Playwright writes of a failed test in its folder: a folder holding one is a failure's. */
const FAILURE_EVIDENCE = /^(?:test-failed-\d+\.png|error-context\.md|trace\.zip)$/;

/**
 * The name of this run: given by the environment in a worker of the run,
 * else made now and put there for the workers to inherit.
 *
 * @returns {string}
 */
export function browserTestRun() {
  const named = process.env[RUN_VARIABLE];
  if (typeof named === 'string' && named !== '') return named;
  const run = `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
  process.env[RUN_VARIABLE] = run;
  return run;
}

/**
 * The output folder of this run in the slot of `port`, under the ignored
 * `test-results` tree.
 *
 * @param {number} port
 * @returns {string}
 */
export function runOutputDir(port) {
  return `./test-results/${port}/${browserTestRun()}`;
}

/**
 * Clear `folder` but the failures in it: a folder holding failure evidence
 * stays whole, every other file goes, and a folder left with nothing goes.
 * Returns the folders kept.
 *
 * @param {string} folder
 * @returns {Promise<string[]>}
 */
async function keepFailures(folder) {
  const entries = await readdir(folder, { withFileTypes: true });
  if (entries.some(entry => entry.isFile() && FAILURE_EVIDENCE.test(entry.name))) return [folder];
  const kept = [];
  for (const entry of entries) {
    const inside = path.join(folder, entry.name);
    if (entry.isDirectory()) kept.push(...await keepFailures(inside));
    else await rm(inside, { force: true });
  }
  if (kept.length === 0) await rm(folder, { recursive: true, force: true });
  return kept;
}

/**
 * What the earlier runs of a slot left (`slot`: `test-results/<port>`), all
 * but `current`, cleared but their failures (`keepFailures`). Returns the
 * failures' folders kept.
 *
 * @param {string} slot
 * @param {string} current - This run's folder name in the slot
 * @returns {Promise<string[]>}
 */
export async function clearEarlierRuns(slot, current) {
  let entries;
  try {
    entries = await readdir(slot, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const kept = [];
  for (const entry of entries) {
    if (entry.name === current) continue;
    const inside = path.join(slot, entry.name);
    if (entry.isDirectory()) kept.push(...await keepFailures(inside));
    else await rm(inside, { force: true });
  }
  return kept;
}

/**
 * Playwright's `globalSetup`: once a run, in the runner, before any test.
 * Clears what the slot's earlier runs left but their failures, and says
 * where those are.
 *
 * @param {import('@playwright/test').FullConfig} config
 */
export default async function clearSlotBeforeRun(config) {
  const outputs = new Set(config.projects.map(project => project.outputDir));
  for (const output of outputs) {
    const kept = await clearEarlierRuns(path.dirname(output), path.basename(output));
    if (kept.length > 0) {
      console.log(`[run-results] Failures of earlier runs in this slot, kept until removed by hand: ${kept.join(', ')}`);
    }
  }
}
