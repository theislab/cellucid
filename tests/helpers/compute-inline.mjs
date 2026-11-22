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
 * it cannot compute from, and nothing else.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { arraysOf, runChain } from '../../assets/js/app/compute/chain.js';
import { elementsOf, outputsOf as recipeOutputs, summaryOf } from '../../assets/js/app/compute/methods/define-method.js';
import { passGenesOf } from '../../assets/js/app/compute/price.js';
import { STREAM_SLOTS, runInline } from '../../assets/js/numerics/engine/inline.js';
import { blocksOf } from '../../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, passPlan } from '../../assets/js/numerics/pass/cuts.js';
import { grainsOf } from '../../assets/js/numerics/pass/grain.js';
import { ELEMENTS, buffersOf, checkedStreams, shapeOf } from '../../assets/js/numerics/program.js';
import { MODULES } from '../../scripts/build-wasm-numerics.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
let binary = null;

/** The compiled WebAssembly kernels (the 32-bit build), once. */
export function kernels() {
  binary ??= new WebAssembly.Module(readFileSync(path.join(ROOT, MODULES[0].path)));
  return binary;
}

/** What the store says of a categorical it took: the cells of each category, and those of none. */
function aboutOf(element) {
  if (element.column?.kind !== 'categorical') return {};
  const sizes = new Array(element.column.categories.length).fill(0);
  let missing = 0;
  for (const code of element.column.codes) {
    if (code >= 0) sizes[code]++;
    else missing++;
  }
  return { sizes, missing };
}

/** Entries of a block of an in-memory stream: small, so a stream here has several. */
export const SLOT_ENTRIES = 4096;

/**
 * The passes of a method that reads the matrix held here: each over every
 * gene or the positions given, in the scope's order (`chain.js` `Pass`;
 * its cut only sizes the chain's plan: `runInline` reads the blocks it is
 * handed).
 */
function inlinePasses(entry) {
  const role = entry.method.inputs.find(input => input.kind === 'expression')?.role;
  if (role === undefined || entry.reuse) return {};
  const { matrix } = entry.arrays[role];
  const passes = {};
  for (const [key, { genes }] of passGenesOf(entry)) {
    const positions = genes === null ? null : entry.arrays[genes]?.positions ?? null;
    const selected = positions === null ? matrix.genes : positions.length;
    const cut = passPlan({ orientation: BY_CELLS, rows: matrix.rows, genes: selected, majorEntries: new Float64Array(grainsOf(matrix.rows)) });
    passes[key] = { cut, rows: matrix.rows, permuted: false, storeKey: 'stored', genes: positions, facts: null, readMs: () => 0 };
  }
  return passes;
}

/**
 * @param {Array<{method: Object, resolved: Object, shape: Object, feeds?: Object, keys: Record<string, string>, reuse?: boolean,
 *   inputs: Record<string, {key: string|null, columns: [number, number]|null}>, arrays?: Record<string, Record<string, any>>,
 *   answers?: Record<string, Record<string, any>>}>} run - `answers`: by input role and part, what the page's fill of it
 *   answers beside the array (a labeling's `{categories}`); `arrays`: by input role, the parts handed over (`values`; `indptr`, `indices`, `data`, `diagonal`; a gene
 *   selection's `positions`; the matrix's `matrix`, its `orientation` (`BY_CELLS` when not given) and the cells'
 *   stored `totals`)
 * @param {{order?: 'forward'|'reverse', slotEntries?: number}} [how] - Each engine step's units in this order, and the
 *   entries a block of a stream holds (`SLOT_ENTRIES` unless said): neither may change a byte
 * @returns {Array<{elements?: Object[], summary?: Object, summaries: Object[], chain: Object, read: Object, ended: Object|null}>}
 *   One a method of the run
 */
export function computeInline(run, { order = 'forward', slotEntries = SLOT_ENTRIES } = {}) {
  const plan = runChain(run.map(entry => ({ ...entry, passes: entry.passes ?? inlinePasses(entry) })));
  const made = [];
  const outputsOf = step => made[step].outputs;
  return run.map((entry, index) => {
    const steps = plan.methods[index];
    /** What each fill answered, as the page's run keeps it (`filled`). */
    const filled = {};
    for (const at of steps.steps) {
      const step = plan.steps[at];
      const inputs = {};
      for (const [input, link] of Object.entries(step.links)) inputs[input] = outputsOf(link.step)[link.output];
      for (const fill of steps.fills.filter(candidate => candidate.step === at)) {
        if (fill.pass !== undefined && fill.part !== 'order') {
          // A stream: the matrix held here, over the genes of its pass, in blocks.
          const { matrix, orientation = BY_CELLS } = entry.arrays[fill.role];
          const { genes } = steps.passes[fill.pass];
          const blocks = blocksOf(matrix, { orientation, genes: genes ?? undefined, slotEntries, unitEntries: Math.max(1, Math.floor(slotEntries / 8)) });
          inputs[fill.input] = blocks;
          filled[fill.role] = { ...filled[fill.role], [fill.part]: { entries: blocks.integers?.entries ?? null, rounded: 0 } };
          continue;
        }
        const given = entry.arrays?.[fill.role]?.[fill.part];
        // A selection's positions where none is given: every gene of the matrix's axis.
        const array = given ?? (fill.part === 'positions' ? Int32Array.from({ length: entry.shape.expression.genes }, (_, gene) => gene) : undefined);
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
      const empties = steps.empties.filter(candidate => candidate.step === at);
      if (empties.length > 0) {
        const streams = Object.keys(step.streams ?? {});
        const lengths = Object.fromEntries(Object.entries(inputs).filter(([name]) => !streams.includes(name)).map(([name, array]) => [name, array.length]));
        for (const empty of empties) lengths[empty.input] = 0;
        const cuts = Object.fromEntries(streams.map(name => [name, { integers: inputs[name].integers, plan: inputs[name].plan }]));
        // As the run below holds its streams: in `runInline`'s slots.
        const slots = Object.fromEntries(streams.map(name => [name, STREAM_SLOTS]));
        const specs = buffersOf(step.program, shapeOf(step.program, step.params, lengths, checkedStreams(step.program, cuts), slots));
        for (const empty of empties) inputs[empty.input] = new ELEMENTS[specs[empty.input].type].Type(0);
      }
      made[at] = runInline(step.program, { params: step.params, inputs, order, kernels: step.program.wasm ? kernels() : undefined });
    }
    const summaries = steps.steps.map(at => made[at].summary);
    const read = Object.fromEntries(Object.entries(steps.reads).map(([name, { step, output }]) => [name, outputsOf(step)[output]]));
    const context = { resolved: entry.resolved, shape: entry.shape, keys: entry.keys, inputs: entry.inputs, arrays: arraysOf(steps, outputsOf), summaries, read, filled };
    const ended = entry.method.kernel.ended?.(context) ?? null;
    if (ended !== null) return { summaries, chain: steps, read, ended };
    const elements = elementsOf(entry.method, context);
    // The elements are in the order of the outputs the recipe writes.
    const about = Object.fromEntries(recipeOutputs(entry.method, entry.resolved.params).map((output, at) => [output.role, aboutOf(elements[at])]));
    return { elements, summary: summaryOf(entry.method, { ...context, about }), summaries, chain: steps, read, ended };
  });
}
