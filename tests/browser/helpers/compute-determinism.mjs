/**
 * The determinism witness across engines, made once for its spec files.
 *
 * The same kernel program on the same input gives the same bytes: on one
 * worker and on every worker of the pool, on shared memory (a cross-origin
 * isolated page) and on handed-over buffers (any other page). So does every
 * example of every Compute method's kernel, run whole (`kernel.examples`,
 * `tests/helpers/kernel-examples.mjs`): the numbers a kernel makes outside
 * its programs (its recipe, its elements, its summary) beside the
 * programs' bytes. And the analyses' statistics give one result: markers,
 * two samples, composition, pseudobulk with edgeR and limma, the Detailed
 * view's tests and the density curve on fixed inputs
 * (`analysis-values.mjs`), each area's values digested.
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
 * A test is one program, or one method's kernel, in one configuration
 * (`CONFIGURATIONS`: shared memory or handed-over buffers, the workers from
 * their sources or from their bundle), and holds one worker and the pool to
 * one result: each run starts its own gang of workers, so a test's time is
 * its examples' and does not grow as programs, methods or configurations
 * join the lists, which make the tests. A spec file is one section in one
 * configuration (`determinismTests`,
 * `compute-determinism-<programs|methods>-<configuration>.spec.mjs`)
 * and the analyses (`analysesTest`): the bounded CI runner holds a file's
 * tests in one browser process (`scripts/run-browser-shard-bounded.mjs`), so
 * a file's count is the programs', or the methods', and grows by one a
 * program or method, never by the configurations.
 *
 * Each test writes its result to `test-results-determinism/`, a file a test
 * (`<engine>.runs.<program>@<configuration>.json`,
 * `<engine>.methods.<method>@<configuration>.json`,
 * `<engine>.analyses.json`), where `node scripts/compare-determinism.mjs`
 * holds a program's configurations in an engine, and the three engines (and
 * another machine's records), to one result. A test removes its file before
 * it runs, so a test that fails leaves no earlier run's record to be
 * compared. No digest is stored in the repository: runs are compared with
 * runs.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { METHODS } from '../../../assets/js/app/compute/methods/index.js';
import { loadPrograms } from '../../../assets/js/numerics/programs/index.js';
import { DETERMINISM_RECORDS_DIR, determinismFileName } from '../../../scripts/compare-determinism.mjs';
import { examplesOf } from '../../helpers/kernel-examples.mjs';
import { serveIsolated } from './isolation.mjs';
import { APP_ORIGIN, DEPLOYED_APP_ORIGIN } from './origins.mjs';
import { expect } from './test.mjs';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

/** Ten cores: a pool of eight workers. */
const DEVICE = Object.freeze({ device: { hardwareConcurrency: 10 } });

/** The programs' ids, in the list's order: a test each. */
const PROGRAM_IDS = (await loadPrograms()).map(program => program.id);

/** The ids of the methods whose kernels give examples, in `METHODS`' order: a test each. */
const METHOD_IDS = [...new Set(examplesOf(METHODS).map(([method]) => method.id))];

/**
 * In the page: every example of the program `id`, on one worker and on the pool's, each output as its SHA-256, and
 * the pool's size.
 */
async function programRuns(id) {
  const { runKernel } = await import('/assets/js/app/worker-pool/kernel-run.js');
  const { poolWorkerCount } = await import('/assets/js/app/worker-pool/worker-pool.js');
  const program = await (await import('/assets/js/numerics/programs/index.js')).loadProgram(id);
  const { makeStream } = await import('/assets/js/numerics/rng.js');
  const { heldMachine, holdMachine } = await import('/assets/js/utils/machine.js');
  const { sha256Hex } = await import('/assets/js/utils/sha256.js');
  const runs = [];
  for (const [pass, workers] of [['one', 1], ['pool', null]]) {
    holdMachine({ ...heldMachine(), gangWorkers: workers });
    for (const example of program.examples) {
      const { summary, outputs, made } = await runKernel(program, { params: example.params, inputs: example.inputs(makeStream(1)) });
      const digests = {};
      for (const [name, array] of Object.entries(outputs)) {
        digests[name] = `${array.constructor.name}[${array.length}] ${await sha256Hex(new Uint8Array(array.buffer, array.byteOffset, array.byteLength))}`;
      }
      runs.push({ pass, program: program.id, example: example.name, workers: made.workers, transport: made.transport, summary, digests });
    }
  }
  return { pool: poolWorkerCount(), runs };
}

/**
 * In the page: every example of the kernel of the method `id`, run whole on one worker and on the pool's, each
 * element and the summary, and the pool's size.
 */
async function methodRuns(id) {
  const { METHODS } = await import('/assets/js/app/compute/methods/index.js');
  const { poolWorkerCount } = await import('/assets/js/app/worker-pool/worker-pool.js');
  const { heldMachine, holdMachine } = await import('/assets/js/utils/machine.js');
  const { exampleEntry, examplesOf, recordOf, runOnChain } = await import('/tests/helpers/kernel-examples.mjs');
  const runs = [];
  for (const [pass, workers] of [['one', 1], ['pool', null]]) {
    holdMachine({ ...heldMachine(), gangWorkers: workers });
    for (const [method, example] of examplesOf(METHODS.filter(each => each.id === id))) {
      const made = await runOnChain(exampleEntry(method, example));
      runs.push({ pass, program: method.id, example: example.name, workers: made.workers, transport: made.transport, ...await recordOf(made) });
    }
  }
  return { pool: poolWorkerCount(), runs };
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

/**
 * The file of this engine's record that a test writes: a section, or a part of it (`scripts/compare-determinism.mjs`).
 * It is removed first, so a test that fails leaves no earlier run's record in it.
 */
async function recordFile(testInfo, section, part = null) {
  const folder = path.join(ROOT, DETERMINISM_RECORDS_DIR);
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, determinismFileName(testInfo.project.name, section, part));
  await rm(file, { force: true });
  return { write: runs => writeFile(file, `${JSON.stringify(runs, null, 1)}\n`) };
}

/** Where the page is served, each a spec file of every program and one of every method: its transport and where its workers start from. */
const CONFIGURATIONS = Object.freeze([
  { name: 'shared-sources', title: 'shared memory, workers from their sources', transport: 'shared', isolated: true, origin: APP_ORIGIN },
  { name: 'handed-sources', title: 'handed-over buffers, workers from their sources', transport: 'handed', isolated: false, origin: APP_ORIGIN },
  { name: 'shared-bundle', title: 'shared memory, workers from their bundle', transport: 'shared', isolated: true, origin: DEPLOYED_APP_ORIGIN },
  { name: 'handed-bundle', title: 'handed-over buffers, workers from their bundle', transport: 'handed', isolated: false, origin: DEPLOYED_APP_ORIGIN },
]);

/** Run `inPage(id)` on one worker and on the pool's, served as `configuration` says: one result for both, which it answers. */
async function oneResult(context, page, configuration, inPage, id) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.stack || error.message));
  await serveIsolated(context, configuration.isolated);
  await page.goto(`${configuration.origin}/`, { waitUntil: 'domcontentloaded' });
  expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(configuration.isolated);
  const { pool, runs } = await page.evaluate(inPage, id);
  expect(runs.every(run => run.transport === configuration.transport)).toBe(true);
  // A run may take fewer workers than the pool has (one resolution is one worker's work, and some programs' every
  // run is), so the two passes are told apart by what was asked: the pool's pass had several workers to take.
  const single = runs.filter(run => run.pass === 'one');
  const many = runs.filter(run => run.pass === 'pool');
  expect(single.length).toBeGreaterThan(0);
  expect(single.every(run => run.workers === 1)).toBe(true);
  expect(many.length).toBe(single.length);
  expect(pool).toBeGreaterThan(1);
  expect(many.every(run => run.workers <= pool)).toBe(true);
  expect(many.map(resultOf)).toEqual(single.map(resultOf));
  expect(errors).toEqual([]);
  return single.map(resultOf);
}

/** By section, what makes its tests: the ids, what runs in the page, and the title. */
const SECTIONS = Object.freeze({
  runs: { ids: PROGRAM_IDS, inPage: programRuns, title: 'each kernel program gives one result on one worker and on eight' },
  methods: { ids: METHOD_IDS, inPage: methodRuns, title: 'each method\'s kernel, every example run whole, gives one result on one worker and on eight' },
});

/**
 * The tests of a spec file, declared with its `test` (`./test.mjs`, which retires the page's application): a test
 * each program (`section` 'runs') or method's kernel (`methods`) served as the configuration named
 * `configurationName` says, each writing its part of the engine's record.
 *
 * @param {import('@playwright/test').TestType<any, any>} test
 * @param {'runs'|'methods'} section
 * @param {string} configurationName - Of `CONFIGURATIONS`
 */
export function determinismTests(test, section, configurationName) {
  const { ids, inPage, title } = SECTIONS[section];
  const configuration = CONFIGURATIONS.find(each => each.name === configurationName);
  if (configuration === undefined) throw new RangeError(`No configuration is named '${configurationName}'.`);
  test.describe(`${title}, ${configuration.title}`, () => {
    test.use(DEVICE);
    for (const id of ids) {
      test(id, async ({ context, page }, testInfo) => {
        const record = await recordFile(testInfo, section, `${id}@${configuration.name}`);
        await record.write(await oneResult(context, page, configuration, inPage, id));
      });
    }
  });
}

/** The test of the analyses' statistics on fixed inputs, declared with a spec file's `test`, writing the engine's `analyses` section. */
export function analysesTest(test) {
  test.describe('the analyses\' statistics', () => {
    test.use(DEVICE);
    test('on fixed inputs give their values in this engine', async ({ page }, testInfo) => {
      const record = await recordFile(testInfo, 'analyses');
      const errors = [];
      page.on('pageerror', error => errors.push(error.stack || error.message));
      await page.goto(`${APP_ORIGIN}/`, { waitUntil: 'domcontentloaded' });
      const analyses = await page.evaluate(analysisRuns);
      expect(analyses.length).toBeGreaterThan(0);
      expect(analyses.every(run => run.summary.values > 0)).toBe(true);
      expect(errors).toEqual([]);
      await record.write(analyses);
    });
  });
}
