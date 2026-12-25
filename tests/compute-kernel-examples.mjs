/**
 * The numbers a Compute kernel makes outside its programs (`resolve`, the
 * page-side `elements` and `summary`, and the chain that links its steps)
 * are the same however the run is cut and wherever it runs: every example
 * of every method's kernel (`kernel.examples`) is run whole, in one thread
 * as the validation tests run a method (`compute-inline.mjs`), with each
 * step's units reversed and a matrix read in other blocks and by genes,
 * and through the page's own engine path on the worker pool
 * (`helpers/kernel-examples.mjs` `runOnChain`) on two and three workers,
 * on shared memory and on handed-over buffers; on shared memory one worker
 * makes every WebAssembly memory of a run, two at the most, so no worker
 * makes one while others wait for it (`numerics/engine/member.js`
 * `homeOf`). Every element's bytes,
 * type and length, its other parts and the summary are compared with the
 * first run's, every NaN of whose elements is the quiet NaN; nothing is
 * compared with a stored value. A method with a
 * sweep runs each example as a ladder too (its value and one on either
 * side), and each rung is held to the run of its value alone.
 *
 * The programs' own examples are compared the same way, cut by cut, in
 * `numerics-programs.test.mjs`; the same examples run in each browser
 * engine in `browser/compute-determinism-*.spec.mjs`, whose records
 * `scripts/compare-determinism.mjs` holds to one result.
 *
 * The files `compute-kernel-examples-<k>-of-2.test.mjs` run these tests in shares, beside one another.
 */
import assert from 'node:assert/strict';

import { METHODS } from '../assets/js/app/compute/methods/index.js';
import { forgetGangWorkers } from '../assets/js/app/worker-pool/frame-watch.js';
import { chainTransport, forgetKernelRuns } from '../assets/js/app/worker-pool/kernel-run.js';
import { getWorkerPool } from '../assets/js/app/worker-pool/worker-pool.js';
import { resetMemoryModel } from '../assets/js/data/memory-budget.js';
import { BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { holdMachine } from '../assets/js/utils/machine.js';
import { determinismDifferences, determinismFileName, recordsOf } from '../scripts/compare-determinism.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { assertQuietNaNs } from './helpers/compare-program.mjs';
import { elementArrays, exampleEntry, examplesOf, recordOf, runOnChain } from './helpers/kernel-examples.mjs';
import { installPoolWorkers } from './helpers/node-pool-workers.mjs';
import { testShare } from './helpers/test-shares.mjs';

/** A block of a stream in the other cut: a few entries, so a pass has many blocks and a gene run ends mid-block. */
const FEW_ENTRIES = 97;

const readsMatrix = method => method.inputs.some(input => input.kind === 'expression');

/**
 * Three values of what a sweep sets around an example's own, within its bounds: the ladder an example of a method
 * with a sweep is run as.
 */
function ladderAround(method, asked) {
  const entry = method.options.entry(method.sweep.each);
  const value = asked[method.sweep.each];
  const near = entry.integer === true ? [value - 1, value, value + 1] : [value / 2, value, value * 2];
  return near.filter(each => (entry.min === undefined || each >= entry.min) && (entry.above === undefined || each > entry.above) && (entry.max === undefined || each <= entry.max));
}

/**
 * The examples of every method with a sweep as ladders (those a ladder may be asked of: a refinement is one resolution),
 * each with the runs of its rungs alone and the ladder that computes them in one chain (`compute-inline.mjs`).
 */
function laddersOf() {
  return examplesOf(METHODS.filter(method => method.sweep !== null)).flatMap(([method, example]) => {
    const asked = { ...method.options.defaults(), ...example.params };
    const values = ladderAround(method, asked);
    if (!method.options.validate({ ...asked, [method.sweep.list]: values }).valid) return [];
    const alone = values.map(value => exampleEntry(method, { ...example, params: { ...example.params, [method.sweep.each]: value } }));
    const ladder = { ...alone[0], sweep: values, rungs: alone.map(entry => ({ resolved: entry.resolved, keys: entry.keys })) };
    return [{ what: `${method.id}, ${example.name}, at ${values.join(', ')}`, alone, ladder }];
  });
}

/**
 * Registers share `part` of `parts` of these tests (`helpers/test-shares.mjs`).
 *
 * @param {number} part - From 1
 * @param {number} parts
 */
export function kernelExampleTests(part, parts) {
  const share = testShare(part, parts);

  share('every method\'s kernel gives examples, each with a name of its own that resolves on its shape', () => {
    const gaps = [];
    for (const method of METHODS) {
      const examples = method.kernel.examples;
      if (!Array.isArray(examples) || examples.length === 0) {
        gaps.push(`${method.id}: its kernel gives no examples (kernels/${method.id}.js examples: [{name, params, run(rng) → {shape, inputs}}])`);
        continue;
      }
      const names = examples.map(example => example.name);
      if (new Set(names).size !== names.length) gaps.push(`${method.id}: two examples share a name`);
      for (const example of examples) {
        if (typeof example.name !== 'string' || example.name === '' || typeof example.run !== 'function' || example.params === null || typeof example.params !== 'object') {
          gaps.push(`${method.id}: an example is {name, params, run}`);
          continue;
        }
        try {
          exampleEntry(method, example);
        } catch (error) {
          gaps.push(`${method.id}, ${example.name}: ${error.message}`);
        }
      }
    }
    assert.deepEqual(gaps, []);
  });

  share('every kernel example gives the same elements and summary in one thread with its units reversed, its matrix in other blocks and by genes, each NaN the quiet NaN', async () => {
    for (const [method, example] of examplesOf(METHODS)) {
      const what = `${method.id}, ${example.name}`;
      const [first] = computeInline([exampleEntry(method, example)]);
      assertQuietNaNs(elementArrays(first), what);
      const expected = await recordOf(first);
      const [reversed] = computeInline([exampleEntry(method, example)], { order: 'reverse', slotEntries: FEW_ENTRIES });
      assert.deepEqual(await recordOf(reversed), expected, `${what}: units reversed, ${FEW_ENTRIES} entries a block`);
      if (readsMatrix(method)) {
        const [byGenes] = computeInline([exampleEntry(method, example, { orientation: BY_GENES })], { slotEntries: FEW_ENTRIES });
        assert.deepEqual(await recordOf(byGenes), expected, `${what}: read by genes`);
      }
    }
  });

  for (const [transport, isolated] of [['shared', true], ['handed', false]]) {
    share(`${transport}: every kernel example gives on the page's workers what it gives in one thread, on two workers and on three`, async t => {
      /** The worker that made each WebAssembly memory of the run under way. @type {Array<object>} */
      const memories = [];
      installPoolWorkers(t, { memory: worker => memories.push(worker) });
      const before = Object.getOwnPropertyDescriptor(globalThis, 'crossOriginIsolated');
      Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: isolated });
      t.after(() => {
        getWorkerPool().terminate();
        holdMachine(null);
        resetMemoryModel();
        if (before === undefined) delete globalThis.crossOriginIsolated;
        else Object.defineProperty(globalThis, 'crossOriginIsolated', before);
      });
      assert.equal(chainTransport(), transport);
      let memoriesMade = 0;
      let several = false;
      for (const [method, example] of examplesOf(METHODS)) {
        const [inline] = computeInline([exampleEntry(method, example)]);
        const expected = await recordOf(inline);
        for (const workers of [2, 3]) {
          // Five cores: a pool of three workers, each step on as many as asked where its units allow.
          holdMachine({ cores: 5, gangWorkers: workers });
          forgetKernelRuns();
          forgetGangWorkers();
          resetMemoryModel();
          memories.length = 0;
          const made = await runOnChain(exampleEntry(method, example), workers === 3 && readsMatrix(method) ? { slotEntries: FEW_ENTRIES } : {});
          assert.equal(made.transport, transport);
          if (isolated) assert.ok(memories.length <= 2 && new Set(memories).size <= 1, `${method.id}, ${example.name}: ${memories.length} WebAssembly memories made by ${new Set(memories).size} of ${workers} workers`);
          memoriesMade += memories.length;
          several ||= made.workers > 1;
          assert.deepEqual(await recordOf(made), expected, `${method.id}, ${example.name}: ${workers} workers, ${transport}`);
        }
      }
      assert.ok(several, 'some example ran on several workers');
      assert.ok(memoriesMade > 0, 'some example runs the kernels on a WebAssembly memory');
    });
  }

  share('every rung of a ladder is the run of its value alone, in one thread with its units in either order', async () => {
    const ladders = laddersOf();
    assert.ok(ladders.length > 0, 'some example is run as a ladder');
    for (const { what, alone, ladder } of ladders) {
      const expected = await Promise.all(alone.map(async entry => recordOf(computeInline([entry])[0])));
      for (const order of ['forward', 'reverse']) {
        const [made] = computeInline([ladder], { order });
        assert.equal(made.rungs.length, alone.length);
        assert.deepEqual(await Promise.all(made.rungs.map(recordOf)), expected, `${what}: units ${order}`);
      }
    }
  });

  for (const [transport, isolated] of [['shared', true], ['handed', false]]) {
    share(`${transport}: every rung of a ladder computed on the page's workers is the run of its value alone, on two workers and on three`, async t => {
      installPoolWorkers(t);
      const before = Object.getOwnPropertyDescriptor(globalThis, 'crossOriginIsolated');
      Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: isolated });
      t.after(() => {
        getWorkerPool().terminate();
        holdMachine(null);
        resetMemoryModel();
        if (before === undefined) delete globalThis.crossOriginIsolated;
        else Object.defineProperty(globalThis, 'crossOriginIsolated', before);
      });
      let several = false;
      for (const { what, alone, ladder } of laddersOf()) {
        const expected = await Promise.all(alone.map(async entry => recordOf(computeInline([entry])[0])));
        for (const workers of [2, 3]) {
          holdMachine({ cores: 5, gangWorkers: workers });
          forgetKernelRuns();
          forgetGangWorkers();
          resetMemoryModel();
          const made = await runOnChain(ladder);
          assert.equal(made.transport, transport);
          several ||= made.workers > 1;
          assert.deepEqual(await Promise.all(made.rungs.map(recordOf)), expected, `${what}: ${workers} workers, ${transport}`);
        }
      }
      assert.ok(several, 'a ladder ran a rung a worker');
    });
  }

  share('the engines\' records of the kernel examples and the analyses are held to one result, section by section', () => {
    const run = (program, example, digest) => ({ program, example, summary: { cells: 3 }, digests: { out: digest } });
    const chromium = { name: 'chromium', runs: [run('a', 'one', 'x')], methods: [run('pca', 'first', 'p')], analyses: [run('analysis', 'markers', 'm')] };
    assert.deepEqual(determinismDifferences([chromium, { ...chromium, name: 'webkit' }]), []);
    const differences = determinismDifferences([
      chromium,
      { name: 'firefox', runs: chromium.runs, methods: [run('pca', 'first', 'q')], analyses: [] },
    ]);
    assert.equal(differences.length, 2);
    assert.ok(differences[0].includes('methods') && differences[0].includes('pca: first') && differences[0].includes('firefox'), differences[0]);
    assert.ok(differences[1].includes('analyses') && differences[1].includes('analysis: markers') && differences[1].includes('not in firefox'), differences[1]);
    // An engine's record is its files, read together: a section whole, or a part of it a file (a program or a method
    // in one configuration), the parts of a section one after the other and named.
    const twoPrograms = [run('a', 'one', 'x'), run('b', 'one', 'y')];
    const files = {
      [determinismFileName('webkit', 'runs', 'a@shared')]: twoPrograms.slice(0, 1),
      [determinismFileName('webkit', 'runs', 'a@handed')]: twoPrograms.slice(0, 1),
      [determinismFileName('webkit', 'runs', 'b@shared')]: twoPrograms.slice(1),
      [determinismFileName('webkit', 'methods', 'pca@shared')]: chromium.methods,
      [determinismFileName('mac.chromium', 'runs', 'a@shared')]: twoPrograms.slice(0, 1),
      [determinismFileName('mac.chromium', 'runs', 'a@handed')]: twoPrograms.slice(0, 1),
      [determinismFileName('mac.chromium', 'runs', 'b@shared')]: twoPrograms.slice(1),
      [determinismFileName('mac.chromium', 'methods', 'pca@shared')]: chromium.methods,
    };
    const read = held => file => JSON.stringify(held[file]);
    const records = recordsOf(Object.keys(files), read(files));
    const parts = { runs: ['a@shared', 'a@handed', 'b@shared'], methods: ['pca@shared'] };
    assert.deepEqual(records, [
      { name: 'webkit', parts, runs: [twoPrograms[0], ...twoPrograms], methods: chromium.methods },
      { name: 'mac.chromium', parts, runs: [twoPrograms[0], ...twoPrograms], methods: chromium.methods },
    ]);
    assert.deepEqual(determinismDifferences(records), []);
    // A run is held to one result in every part of a record that holds it (a program in each configuration), and
    // every record holds the same parts: a configuration that gave other bytes, or ran in one engine only, is named.
    const other = { ...files, [determinismFileName('webkit', 'runs', 'a@handed')]: [run('a', 'one', 'z')] };
    assert.deepEqual(determinismDifferences(recordsOf(Object.keys(other), read(other))), [
      "a: one: output 'out' is x in one part of webkit and z in another",
    ]);
    const fewer = Object.fromEntries(Object.entries(files).filter(([file]) => file !== determinismFileName('mac.chromium', 'runs', 'a@handed')));
    assert.deepEqual(determinismDifferences(recordsOf(Object.keys(fewer), read(fewer))), ["runs part 'a@handed': in webkit, not in mac.chromium"]);
    assert.throws(() => recordsOf(['chromium.json'], () => '[]'), { code: 'determinism-file-name' });
    assert.throws(() => recordsOf(['chromium.runs.a.b.json'], () => '[]'), { code: 'determinism-file-name' });
    assert.throws(() => determinismFileName('chromium', 'other'), { code: 'determinism-section' });
    assert.throws(() => determinismFileName('chromium', 'runs', 'a.b'), { code: 'determinism-part-name' });
  });
}
