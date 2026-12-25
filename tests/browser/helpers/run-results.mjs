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
 * When a run ends (the teardown `globalSetup` returns), what it left is
 * cleared but its failures' evidence, and when a run starts (`globalSetup`,
 * this module's default export), what the earlier runs of its slot left is
 * cleared the same way, for a run killed before its teardown (only folders
 * named as runs are: a config may put its output beside files of its own,
 * and those are never a run's to remove): a folder that
 * holds what Playwright writes of a failure (its screenshot, error context or
 * trace, `FAILURE_EVIDENCE`) is kept whole, and everything else goes (the
 * passing tests' outputs, a run left empty), so the slot holds the failures
 * still to be read and nothing more. A failure's folder is removed by hand
 * once it has been read.
 *
 * Each run has a scratch folder of its own as well
 * (`scripts/lib/run-scratch.mjs`: `cellucid-p` and five random letters or
 * digits in the system's temporary folder, its `owner` file naming the
 * runner), named with the run and inherited the same
 * way (`CELLUCID_BROWSER_TEST_SCRATCH`). The setup makes it the `TMPDIR` of
 * the workers, so what they and the programs they start write there (each
 * browser's profile and downloads, `browser-profile.mjs`, a spec's own
 * folders, R's and Python's temporary files) goes with it when the run ends,
 * and WebKit keeps its website data in it (`webkitEnvironment`). The software
 * GL of WebKit and Firefox on Linux keeps no compiled shaders in files. A run killed
 * outright cannot remove its folder; the next browser run removes every one
 * whose runner has ended on this computer and in this process-id namespace,
 * and leaves a running run's, another computer's and another container's
 * alone.
 *
 * @module tests/browser/helpers/run-results
 */
import { readdir, rm, rmdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  makeRunScratch, removeScratch, runScratchFolder, scratchEnvironment, sweepEndedRuns,
} from '../../../scripts/lib/run-scratch.mjs';
import { macWebkitEnvironment } from './mac-webkit.mjs';

const RUN_VARIABLE = 'CELLUCID_BROWSER_TEST_RUN';
const SCRATCH_VARIABLE = 'CELLUCID_BROWSER_TEST_SCRATCH';
/** A browser run's scratch folder is `cellucid-p` and five letters or digits (`npm test`'s, `cellucid-t` and five). */
export const RUN_SCRATCH_PREFIX = 'cellucid-p';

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
 * This run's scratch folder: given by the environment in a worker of the run,
 * else named now for this process, the runner, which owns it, and put there
 * for the workers to inherit.
 *
 * @returns {string}
 */
export function browserTestScratch() {
  const named = process.env[SCRATCH_VARIABLE];
  if (typeof named === 'string' && named !== '') return named;
  const scratch = runScratchFolder(os.tmpdir(), RUN_SCRATCH_PREFIX);
  process.env[SCRATCH_VARIABLE] = scratch;
  return scratch;
}

/**
 * The environment of a WebKit this run starts. WebKit on macOS keeps a
 * context's website data (its origin-private file system, IndexedDB and
 * local storage, a persistent context's included) under the home's
 * `Library/WebKit/<bundle id>`, which every run of every checkout shares and
 * no run empties, so the stores a run's pages kept would outlive it.
 * CoreFoundation takes that home from `CFFIXED_USER_HOME`: each run's WebKit
 * keeps its data in the run's scratch folder, and it goes with the folder.
 * Only WebKit is given it, since Firefox does not start with it (it finds no
 * profile folder). Elsewhere than macOS the variable is read by nothing.
 * A run that stands in for a Mac adds what draws its letters (`macWebkitEnvironment`).
 *
 * @returns {NodeJS.ProcessEnv}
 */
export function webkitEnvironment() {
  return { ...process.env, ...macWebkitEnvironment(), CFFIXED_USER_HOME: path.join(browserTestScratch(), 'webkit-home') };
}

/**
 * Open the run's scratch folder `scratch`: remove the folders of the browser
 * runs whose runner has ended, make `scratch`, owned by this process, and make it the
 * temporary folder of the processes this one starts from now on (the
 * workers). Returns the folders of ended runs that could not be removed, and
 * the way to remove `scratch`.
 *
 * @param {string} scratch
 * @returns {{unswept: {folder: string, error: Error}[], close: () => Error|null}}
 */
function openRunScratch(scratch) {
  const unswept = sweepEndedRuns(path.dirname(scratch), RUN_SCRATCH_PREFIX);
  makeRunScratch(scratch);
  // Mesa opens a file for each shader in the page's own thread, which then waits for the disk (developer page 38/02).
  // Compiling them anew takes no longer.
  Object.assign(process.env, scratchEnvironment(scratch), { MESA_SHADER_CACHE_DISABLE: 'true' });
  return { unswept, close: () => removeScratch(scratch) };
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

/** A run's folder name, as `browserTestRun` makes it: its start time, then its runner's process id. */
const RUN_FOLDER = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-\d+$/;

/**
 * What the earlier runs of a slot left (`slot`: `test-results/<port>`), all
 * but `current`, cleared but their failures (`keepFailures`). Only the
 * slot's run folders (`RUN_FOLDER`) are looked in; anything else there is
 * left as it is. Returns the failures' folders kept.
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
    if (entry.name === current || !entry.isDirectory() || !RUN_FOLDER.test(entry.name)) continue;
    kept.push(...await keepFailures(path.join(slot, entry.name)));
  }
  return kept;
}

/**
 * What a run left in its output folder `output` cleared but its failures
 * (`keepFailures`), and its slot removed once nothing is left in it.
 *
 * @param {string} output
 * @returns {Promise<void>}
 */
export async function clearRunOutput(output) {
  try {
    await keepFailures(output);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  try {
    await rmdir(path.dirname(output));
  } catch (error) {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error?.code)) throw error;
  }
}

/**
 * Playwright's `globalSetup`: once a run, in the runner, before any test and
 * before the workers start (they inherit the environment it sets). Opens the
 * run's scratch folder (`openRunScratch`), clears what the slot's earlier
 * runs left but their failures, and says where those are. Returns the run's
 * teardown, which, once every worker has ended, clears the run's own output
 * folder but its failures, and removes the scratch folder: a passing test's
 * outputs never outlive its run, since a run's slot is its port and the next
 * run may be given another.
 *
 * @param {import('@playwright/test').FullConfig} config
 * @returns {Promise<() => Promise<void>>}
 */
export default async function prepareRun(config) {
  const scratch = openRunScratch(browserTestScratch());
  for (const { folder, error } of scratch.unswept) {
    console.log(`[run-results] The scratch folder of an ended run, ${folder}, could not be removed: ${error.message}`);
  }
  const outputs = new Set(config.projects.map(project => project.outputDir));
  for (const output of outputs) {
    const kept = await clearEarlierRuns(path.dirname(output), path.basename(output));
    if (kept.length > 0) {
      console.log(`[run-results] Failures of earlier runs in this slot, kept until removed by hand: ${kept.join(', ')}`);
    }
  }
  return async function closeRun() {
    for (const output of outputs) await clearRunOutput(output);
    const error = scratch.close();
    if (error !== null) console.log(`[run-results] This run's scratch folder could not be removed: ${error.message}`);
  };
}
