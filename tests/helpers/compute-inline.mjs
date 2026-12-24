/**
 * The methods of a run computed in this thread, as the page computes them
 * but with arrays in hand: the chain `app/compute/chain.js` plans, each
 * engine step run by `runInline`, an input filled from the arrays given, a
 * linked one from the step that made it. A method that reads the matrix is
 * given it held here (`arrays[role].matrix`, `numerics/pass/blocks.js`
 * `inMemoryMatrix`, read by `orientation`), each stream over the genes of
 * its pass (`arrays[<genes role>].positions`, every gene where none is
 * given), the cells' stored totals as `arrays[role].totals`. Answers, for
 * each method, what the page would hand the computed store (`elementsOf`)
 * and the summary (`summaryOf`), with `about` as the store would say it of
 * a categorical; or, where its kernel ends it (`ended`), what it read that
 * it cannot compute from, and nothing else. An output stream a step writes
 * comes back as its rows (`runInline`), and a later step that reads it is
 * given them as blocks cut as the writer's (`rowsSource`). A method in two
 * parts (`chain.js` `partSteps`) runs here as one: each step is handed the
 * arrays an earlier one made at the length it made them, as the page hands
 * its second part over. A ladder (an entry with `sweep`, the values its
 * chain computes, and `rungs`, each rung's recipe and keys) answers each
 * rung's elements and summary, made from its share of what the chain made
 * (`kernel.sweepSplit`) as the page's run makes them.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { arraysOf, runChain, secondPartMade } from '../../assets/js/app/compute/chain.js';
import { passGenesOf } from '../../assets/js/app/compute/price.js';
import { STREAM_SLOTS, runInline } from '../../assets/js/numerics/engine/inline.js';
import { blocksOf } from '../../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, passPlan } from '../../assets/js/numerics/pass/cuts.js';
import { grainsOf } from '../../assets/js/numerics/pass/grain.js';
import { heldRows, rowsSource } from '../../assets/js/numerics/engine/handoff.js';
import { ELEMENTS, buffersOf, callsKernels, checkedStreams, outputCutOf, shapeOf, streamHeadOf } from '../../assets/js/numerics/program.js';
import { MODULES } from '../../scripts/build-wasm-numerics.mjs';
import { entryPlan, madeOf } from './kernel-examples.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
let binary = null;

/** The compiled WebAssembly kernels (the 32-bit build), once. */
export function kernels() {
  binary ??= new WebAssembly.Module(readFileSync(path.join(ROOT, MODULES[0].path)));
  return binary;
}

/** Entries of a block of an in-memory stream: small, so a stream here has several. */
export const SLOT_ENTRIES = 4096;

/**
 * The passes of a method that reads the matrix held here: each over every
 * gene or the positions given, in the scope's order (`chain.js` `Pass`;
 * its cut only sizes the chain's plan: `runInline` reads the blocks it is
 * handed; streams read already are cut as they were).
 */
function inlinePasses(entry) {
  const role = entry.method.inputs.find(input => input.kind === 'expression')?.role;
  if (role === undefined || entry.reuse) return {};
  const passes = {};
  for (const [key, { genes, matrix: of }] of passGenesOf(entryPlan(entry))) {
    const { matrix, streams, order } = entry.arrays[of];
    const positions = genes === null ? null : entry.arrays[genes]?.positions ?? null;
    if (streams !== undefined) {
      const { integers, plan } = streams[key];
      passes[key] = { cut: { integers, plan }, rows: integers.rows, permuted: order.length > 0, storeKey: 'stored', genes: positions, facts: null, readMs: () => 0 };
      continue;
    }
    const selected = positions === null ? matrix.genes : positions.length;
    const cut = passPlan({ orientation: BY_CELLS, rows: matrix.rows, genes: selected, majorEntries: new Float64Array(grainsOf(matrix.rows)) });
    passes[key] = { cut, rows: matrix.rows, permuted: false, storeKey: 'stored', genes: positions, facts: null, readMs: () => 0 };
  }
  return passes;
}

/**
 * @param {Array<{method: Object, resolved: Object, shape: Object, feeds?: Object, keys: Record<string, string>, reuse?: boolean,
 *   inputs: Record<string, {key: string|null, columns: [number, number]|null}>, arrays?: Record<string, Record<string, any>>,
 *   answers?: Record<string, Record<string, any>>, modality?: string|null}>} run - `answers`: by input role and part, what
 *   the page's fill of it answers beside the array (a labeling's `{categories}`); `sweep` and `rungs`: of a ladder, the
 *   values its chain computes and each rung's `{resolved, keys}`; `modality`: the modality the run is of,
 *   as a page's plan says it (`resolve.js` `planModality`; none unless said); `arrays`: by input role, the parts handed over (`values`; `indptr`, `indices`, `data`, `diagonal`; a gene
 *   selection's `positions`; the matrix's `matrix`, its `orientation` (`BY_CELLS` when not given) and the cells'
 *   stored `totals`, or, read already, its `streams` by pass (`passKey`) with the `order` they are read in)
 * @param {{order?: 'forward'|'reverse', slotEntries?: number}} [how] - Each engine step's units in this order, and the
 *   entries a block of a stream holds (`SLOT_ENTRIES` unless said): neither may change a byte
 * @returns {Array<{elements?: Object[], summary?: Object, rungs?: Array<{elements?: Object[], summary?: Object, ended: Object|null}>,
 *   summaries: Object[], chain: Object, read: Object, ended: Object|null}>} One a method of the run
 */
export function computeInline(run, { order = 'forward', slotEntries = SLOT_ENTRIES } = {}) {
  const plan = runChain(run.map(entry => ({ ...entry, passes: entry.passes ?? inlinePasses(entry) })));
  const made = [];
  const outputsOf = step => made[step].outputs;
  return run.map((entry, index) => {
    const steps = plan.methods[index];
    /** What each fill answered, as the page's run keeps it (`filled`). */
    const filled = {};
    /** A second part made from the first (`chain.js` `secondPartMade`): its steps' params and what it is handed from the page. */
    let second = null;
    /** @type {Array<Record<string, number>>} */
    const summaries = [];
    for (const at of steps.steps) {
      if (at === steps.part) second = secondPartMade(steps, outputsOf);
      const step = { ...plan.steps[at], params: second?.params.get(at) ?? plan.steps[at].params };
      const inputs = {};
      for (const each of [...steps.given, ...(second?.given ?? [])].filter(one => one.step === at)) inputs[each.input] = each.values;
      /** The step's inputs of an input the run read nothing of: handed over with no element. */
      const unread = [];
      for (const [input, link] of Object.entries(step.links)) inputs[input] = outputsOf(link.step)[link.output];
      for (const fill of steps.fills.filter(candidate => candidate.step === at)) {
        if (fill.pass !== undefined && fill.part !== 'order') {
          // A stream: the matrix held here, over the genes of its pass, in blocks.
          const { matrix, orientation = BY_CELLS, streams } = entry.arrays[fill.role];
          const { genes } = steps.passes[fill.pass];
          const blocks = streams?.[fill.pass] ?? blocksOf(matrix, { orientation, genes: genes ?? undefined, slotEntries, unitEntries: Math.max(1, Math.floor(slotEntries / 8)) });
          inputs[fill.input] = blocks;
          filled[fill.role] = { ...filled[fill.role], [fill.part]: { entries: blocks.integers?.entries ?? null, rounded: 0 } };
          continue;
        }
        const given = entry.arrays?.[fill.role]?.[fill.part];
        // A selection's positions where none is given: every gene of the matrix's axis.
        const array = given ?? (fill.part === 'positions' ? Int32Array.from({ length: entry.shape.expression.genes }, (_, gene) => gene) : undefined);
        // An input the run read nothing of (no categories named) is handed over empty, as the page's run hands it
        // (`run.js`, `emptyFill`).
        if (array === undefined && entry.inputs?.[fill.role]?.key === null) {
          unread.push({ input: fill.input });
          continue;
        }
        if (array === undefined) throw new Error(`${entry.method.id}: no array was given for the part '${fill.part}' of its input '${fill.role}'.`);
        // The page's engine takes no array longer than the run planned (`handoff.js` `fillHandoff`): nor does this.
        const most = step.inputLengths[fill.input];
        if (typeof most === 'number' && array.length > most) throw new RangeError(`${entry.method.id}: the part '${fill.part}' of its input '${fill.role}' holds ${array.length} elements, more than the ${most} its run planned for '${fill.input}'.`);
        inputs[fill.input] = array;
        if (fill.part === 'positions') filled[fill.role] = { ...filled[fill.role], positions: array };
        // What the page's fill answers beside the array (a labeling's categories), where the run gives it.
        const answer = entry.answers?.[fill.role]?.[fill.part];
        if (answer !== undefined) filled[fill.role] = { ...filled[fill.role], [fill.part]: answer };
      }
      for (const read of steps.streamReads.filter(candidate => candidate.step === at)) inputs[read.input] = streamOfRows(plan.steps, made, step, read, inputs);
      const empties = [...steps.empties.filter(candidate => candidate.step === at), ...unread];
      if (empties.length > 0) {
        const streams = Object.keys(step.streams ?? {}).filter(name => inputs[name] !== undefined);
        const lengths = Object.fromEntries(Object.entries(inputs).filter(([name]) => !streams.includes(name)).map(([name, array]) => [name, array.length]));
        for (const empty of empties) lengths[empty.input] = 0;
        const cuts = Object.fromEntries(streams.map(name => [name, { integers: inputs[name].integers, plan: inputs[name].plan }]));
        // As the run below holds its streams: in `runInline`'s slots.
        const slots = Object.fromEntries(streams.map(name => [name, STREAM_SLOTS]));
        const specs = buffersOf(step.program, shapeOf(step.program, step.params, lengths, checkedStreams(step.program, cuts), slots));
        for (const empty of empties) inputs[empty.input] = new ELEMENTS[specs[empty.input].type].Type(0);
      }
      made[at] = runInline(step.program, { params: step.params, inputs, order, kernels: callsKernels(step.program) ? kernels() : undefined });
      summaries.push(made[at].summary);
      // As the page's run asks it after each step.
      const ended = entry.method.kernel.ended?.({ resolved: entry.resolved, summaries, filled }) ?? null;
      if (ended !== null) return { summaries, chain: steps, ended };
    }
    const read = Object.fromEntries(Object.entries(steps.reads).map(([name, { step, output }]) => [name, outputsOf(step)[output]]));
    const context = { resolved: entry.resolved, shape: entry.shape, keys: entry.keys, inputs: entry.inputs, arrays: arraysOf(steps, outputsOf), summaries, read, filled, modality: entry.modality ?? null };
    if (entry.rungs !== undefined) {
      const rungs = entry.rungs.map((rung, at) => madeOf(entry.method, { ...context, resolved: rung.resolved, keys: rung.keys, ...entry.method.kernel.sweepSplit(context, at, entry.rungs.length) }));
      return { rungs, summaries, chain: steps, read, ended: null };
    }
    return { ...madeOf(entry.method, context), summaries, chain: steps, read };
  });
}

/**
 * The rows an earlier step wrote as an output stream, as the blocks a
 * later step reads them in: cut as the writer cut them (its default cut,
 * which `runInline` writes by), under the reading stream's part names.
 *
 * @param {ReadonlyArray<Object>} chainSteps - The run's chain (`runChain`'s `steps`)
 * @param {Array<{outputs: Record<string, any>}>} made - Each step's run so far
 * @param {Object} step - The reading step
 * @param {{input: string, from: {step: number, stream: string}}} read
 * @param {Record<string, any>} inputs - The reading step's other inputs, as given
 */
function streamOfRows(chainSteps, made, step, read, inputs) {
  const writer = chainSteps[read.from.step];
  const writerLengths = { ...writer.inputLengths };
  for (const [input, link] of Object.entries(writer.links)) writerLengths[input] = made[link.step].outputs[link.output].length;
  const cut = outputCutOf(writer.program, read.from.stream, writer.params, writerLengths);
  const lengths = Object.fromEntries(Object.entries(inputs).filter(([name]) => !Object.hasOwn(step.program.streams, name)).map(([name, array]) => [name, array.length]));
  const specs = buffersOf(step.program, shapeOf(step.program, step.params, lengths, checkedStreams(step.program, { [read.input]: cut }), { [read.input]: STREAM_SLOTS }));
  const head = streamHeadOf(specs, read.input);
  const rows = Object.values(specs).find(spec => spec.stream === read.input && spec.name !== head).name;
  return rowsSource(heldRows(made[read.from.step].outputs[read.from.stream], cut.integers.row), cut, { head, rows });
}
