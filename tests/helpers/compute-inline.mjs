/**
 * The methods of a run computed in this thread, as the page computes them
 * but with arrays in hand: the chain `app/compute/chain.js` plans, each
 * engine step run by `runInline`, an input filled from the arrays given, a
 * linked one from the step that made it. Answers, for each method, what the
 * page would hand the computed store (`elementsOf`) and the summary
 * (`summaryOf`), with `about` as the store would say it of a categorical.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { arraysOf, runChain } from '../../assets/js/app/compute/chain.js';
import { elementsOf, summaryOf } from '../../assets/js/app/compute/methods/define-method.js';
import { runInline } from '../../assets/js/numerics/engine/inline.js';
import { ELEMENTS, buffersOf, shapeOf } from '../../assets/js/numerics/program.js';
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

/**
 * @param {Array<{method: Object, resolved: Object, shape: Object, feeds?: Object, keys: Record<string, string>,
 *   inputs: Record<string, {key: string, columns: [number, number]|null}>, arrays?: Record<string, Record<string, ArrayBufferView>>}>} run -
 *   `arrays`: by input role, the parts handed over (`values`; `indptr`, `indices`, `data`, `diagonal`)
 * @returns {Array<{elements: Object[], summary: Object, summaries: Object[], chain: Object}>} One a method of the run
 */
export function computeInline(run) {
  const plan = runChain(run);
  const made = [];
  const outputsOf = step => made[step].outputs;
  return run.map((entry, index) => {
    const steps = plan.methods[index];
    for (const at of steps.steps) {
      const step = plan.steps[at];
      const inputs = {};
      for (const [input, link] of Object.entries(step.links)) inputs[input] = outputsOf(link.step)[link.output];
      for (const fill of steps.fills.filter(candidate => candidate.step === at)) {
        const array = entry.arrays?.[fill.role]?.[fill.part];
        if (array === undefined) throw new Error(`${entry.method.id}: no array was given for the part '${fill.part}' of its input '${fill.role}'.`);
        inputs[fill.input] = array;
      }
      const empties = steps.empties.filter(candidate => candidate.step === at);
      if (empties.length > 0) {
        const lengths = Object.fromEntries(Object.entries(inputs).map(([name, array]) => [name, array.length]));
        for (const empty of empties) lengths[empty.input] = 0;
        const specs = buffersOf(step.program, shapeOf(step.program, step.params, lengths));
        for (const empty of empties) inputs[empty.input] = new ELEMENTS[specs[empty.input].type].Type(0);
      }
      made[at] = runInline(step.program, { params: step.params, inputs, kernels: step.program.wasm ? kernels() : undefined });
    }
    const summaries = steps.steps.map(at => made[at].summary);
    const context = { resolved: entry.resolved, shape: entry.shape, keys: entry.keys, inputs: entry.inputs, arrays: arraysOf(steps, outputsOf), summaries };
    const elements = elementsOf(entry.method, context);
    const about = Object.fromEntries(entry.method.outputs.map((output, at) => [output.role, aboutOf(elements[at])]));
    return { elements, summary: summaryOf(entry.method, { ...context, about }), summaries, chain: steps };
  });
}
