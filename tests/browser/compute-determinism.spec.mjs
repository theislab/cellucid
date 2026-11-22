/**
 * The same kernel program on the same input gives the same bytes: on one
 * worker and on every worker of the pool, on shared memory (a cross-origin
 * isolated page) and on handed-over buffers (any other page). So does every
 * example of every Compute method's kernel, run whole (`kernel.examples`,
 * `tests/helpers/kernel-examples.mjs`): the numbers a kernel makes outside
 * its programs (its recipe, its elements, its summary) beside the
 * programs' bytes. And the analyses' statistics give one result: markers,
 * two samples, composition, pseudobulk with edgeR and limma, the Detailed
 * view's tests and the density curve on fixed inputs
 * (`helpers/analysis-values.mjs`), each area's values digested.
 *
 * Only an engine can show this of its own workers, `Atomics`, shared
 * WebAssembly memories and message ports; the same comparison on Node's
 * threads is `tests/numerics-programs.test.mjs`. Every example of every
 * program of `assets/js/numerics/programs/index.js` is run through the
 * page's own path (`app/worker-pool/kernel-run.js` `runKernel`, the worker
 * pool, the pool worker), so a program joins by its line in `PROGRAMS`. The
 * pool's workers start from their sources on a page of this machine and from
 * their bundle on a deployed site: both are run.
 *
 * Each engine's result is also written to `test-results-determinism/`, a
 * file for each of the three (`<engine>.runs.json`, `<engine>.methods.json`,
 * `<engine>.analyses.json`), where
 * `node scripts/compare-determinism.mjs` holds the three engines (and
 * another machine's records) to one result. No digest is stored in the
 * repository: runs are compared with runs.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DETERMINISM_RECORDS_DIR, determinismFileName } from '../../scripts/compare-determinism.mjs';
import { expect, test } from './helpers/test.mjs';
import { serveIsolated } from './helpers/isolation.mjs';
import { APP_ORIGIN, DEPLOYED_APP_ORIGIN } from './helpers/origins.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

// Ten cores: a pool of eight workers.
test.use({ device: { hardwareConcurrency: 10 } });

/** In the page: every example of every program, on one worker and on the pool's, each output as its SHA-256. */
async function programRuns() {
  const { runKernel } = await import('/assets/js/app/worker-pool/kernel-run.js');
  const PROGRAMS = await (await import('/assets/js/numerics/programs/index.js')).loadPrograms();
  const { makeStream } = await import('/assets/js/numerics/rng.js');
  const { heldMachine, holdMachine } = await import('/assets/js/utils/machine.js');
  const { sha256Hex } = await import('/assets/js/utils/sha256.js');
  const runs = [];
  for (const [pass, workers] of [['one', 1], ['pool', null]]) {
    holdMachine({ ...heldMachine(), gangWorkers: workers });
    for (const program of PROGRAMS) {
      for (const example of program.examples) {
        const { summary, outputs, made } = await runKernel(program, { params: example.params, inputs: example.inputs(makeStream(1)) });
        const digests = {};
        for (const [name, array] of Object.entries(outputs)) {
          digests[name] = `${array.constructor.name}[${array.length}] ${await sha256Hex(new Uint8Array(array.buffer, array.byteOffset, array.byteLength))}`;
        }
        runs.push({ pass, program: program.id, example: example.name, workers: made.workers, transport: made.transport, summary, digests });
      }
    }
  }
  return runs;
}

/** In the page: every example of every method's kernel, run whole on one worker and on the pool's, each element and the summary. */
async function methodRuns() {
  const { METHODS } = await import('/assets/js/app/compute/methods/index.js');
  const { heldMachine, holdMachine } = await import('/assets/js/utils/machine.js');
  const { exampleEntry, examplesOf, recordOf, runOnChain } = await import('/tests/helpers/kernel-examples.mjs');
  const runs = [];
  for (const [pass, workers] of [['one', 1], ['pool', null]]) {
    holdMachine({ ...heldMachine(), gangWorkers: workers });
    for (const [method, example] of examplesOf(METHODS)) {
      const made = await runOnChain(exampleEntry(method, example));
      runs.push({ pass, program: method.id, example: example.name, workers: made.workers, transport: made.transport, ...await recordOf(made) });
    }
  }
  return runs;
}

/** In the page: the analyses' values on fixed inputs, by area (the first word of a value's label), each area's as the SHA-256 of its float64s. */
async function analysisRuns() {
  const { analysisValues } = await import('/tests/browser/helpers/analysis-values.mjs');
  const { sha256Hex } = await import('/assets/js/utils/sha256.js');
  const values = await analysisValues('', url => fetch(url).then(answer => answer.json()));
  const areas = new Map();
  for (const [label, value] of values) {
    const area = label.slice(0, label.indexOf(' '));
    if (!areas.has(area)) areas.set(area, []);
    areas.get(area).push(value);
  }
  const analyses = [];
  for (const [area, numbers] of areas) {
    const packed = Float64Array.from(numbers);
    analyses.push({ program: 'analysis', example: area, summary: { values: numbers.length }, digests: { values: `Float64Array[${packed.length}] ${await sha256Hex(new Uint8Array(packed.buffer))}` } });
  }
  return analyses;
}

const resultOf = ({ program, example, summary, digests }) => ({ program, example, summary, digests });

/** Write one section of this engine's record (`scripts/compare-determinism.mjs`). */
async function writeSection(testInfo, section, runs) {
  const folder = path.join(ROOT, DETERMINISM_RECORDS_DIR);
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, determinismFileName(testInfo.project.name, section)), `${JSON.stringify(runs, null, 1)}\n`);
}

/**
 * Run `inPage` on one worker and on the pool's, on shared memory and on handed-over buffers, with the workers
 * started from their sources and from their bundle: one result for all, which it answers.
 */
async function oneResultEverywhere(context, page, inPage) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.stack || error.message));
  const served = {};
  for (const [transport, isolated, origin] of [['shared', true, APP_ORIGIN], ['handed', false, APP_ORIGIN], ['shared', true, DEPLOYED_APP_ORIGIN], ['handed', false, DEPLOYED_APP_ORIGIN]]) {
    await test.step(`${transport}, ${origin === APP_ORIGIN ? 'workers from their sources' : 'workers from their bundle'}: one worker and eight`, async () => {
      await serveIsolated(context, isolated);
      await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
      expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(isolated);
      const runs = await page.evaluate(inPage);
      expect(runs.every(run => run.transport === transport)).toBe(true);
      // A run may take fewer workers than the pool has (one resolution is one worker's work), so the two passes are
      // told apart by what was asked, and the pool's pass must have run something on several.
      const single = runs.filter(run => run.pass === 'one');
      const many = runs.filter(run => run.pass === 'pool');
      expect(single.length).toBeGreaterThan(0);
      expect(single.every(run => run.workers === 1)).toBe(true);
      expect(many.length).toBe(single.length);
      expect(many.some(run => run.workers > 1)).toBe(true);
      expect(many.map(resultOf)).toEqual(single.map(resultOf));
      served[transport] ??= single.map(resultOf);
      expect(single.map(resultOf)).toEqual(served[transport]);
    });
  }
  expect(served.handed).toEqual(served.shared);
  expect(errors).toEqual([]);
  return served.shared;
}

test('every kernel program gives one result on one worker and on eight, on shared memory and on handed-over buffers', async ({ context, page }, testInfo) => {
  await writeSection(testInfo, 'runs', await oneResultEverywhere(context, page, programRuns));
});

test('every example of every method\'s kernel, run whole, gives one result on one worker and on eight, on shared memory and on handed-over buffers', async ({ context, page }, testInfo) => {
  await writeSection(testInfo, 'methods', await oneResultEverywhere(context, page, methodRuns));
});

test('the analyses\' statistics on fixed inputs give their values in this engine', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.stack || error.message));
  await page.goto(`${APP_ORIGIN}/`, { waitUntil: 'domcontentloaded' });
  const analyses = await page.evaluate(analysisRuns);
  expect(analyses.length).toBeGreaterThan(0);
  expect(analyses.every(run => run.summary.values > 0)).toBe(true);
  expect(errors).toEqual([]);
  await writeSection(testInfo, 'analyses', analyses);
});
