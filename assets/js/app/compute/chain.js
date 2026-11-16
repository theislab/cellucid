/**
 * @fileoverview The engine steps of one run: what the methods of a run say
 * they compute with (`kernels/<id>.js` `chain`), joined into the one chain
 * the run's programs share (`app/worker-pool/kernel-run.js` `openChain`).
 *
 * A **run** is a method with the methods it needs first (neighbors before
 * clusters), in the order they are computed. Each is a step of the history
 * of its own; the chain is what lets a later one read an earlier one's
 * arrays where they lie, with no copy and no read from storage.
 *
 * - A method whose result is already kept (`reuse: true`) adds no engine
 *   step; whoever reads it reads the kept result like any stored array.
 * - An input a method of the run that computes makes (`feeds`) is **linked**
 *   to that method's output in the arena. Any other input is **filled** by
 *   whoever opened the chain (the reader hands over a latent space's rows
 *   or a graph's), part by part. An optional part the maker does not have
 *   (a made graph has no weights of cells to themselves) and an input no
 *   one feeds are **empty**: handed over with no element.
 *
 * `runChain` only plans: it runs nothing and reads nothing. Pure, and
 * importable in Node.
 *
 * @module app/compute/chain
 */

import { fillHandoff } from '../../numerics/engine/handoff.js';
import { ELEMENTS } from '../../numerics/program.js';

/**
 * @typedef {Object} RunMethod - One method of a run
 * @property {{id: string, inputs: ReadonlyArray<{role: string}>, outputs: ReadonlyArray<{role: string}>, kernel: {chain: Function}}} method
 * @property {Object} resolved - Its kernel's `resolve`
 * @property {Object} shape - What its kernel's `chain` reads of the data's size
 * @property {boolean} [reuse] - Its result is kept already: it computes nothing
 * @property {Record<string, {method: number, output: string}>} [feeds] - By input role: the earlier method of the
 *   run (its index) whose output this input reads
 */

/**
 * @typedef {Object} MethodSteps - What one method of a run is in the chain
 * @property {string} method - Its id
 * @property {boolean} reuse
 * @property {number[]} steps - The chain's steps that are its own, in order (none when it is reused)
 * @property {Array<{role: string, part: string, step: number, input: string}>} fills - The engine inputs to fill, by
 *   the method's input role and the part of it (`values`; a graph's `indptr`, `indices`, `data`, `diagonal`)
 * @property {Array<{step: number, input: string}>} empties - The engine inputs handed over with no element (`emptyFill`)
 * @property {Record<string, {step: number, parts: Record<string, string>}>} gives - By output role: the step and
 *   the engine outputs its arrays are read from
 */

/**
 * The chain of a run.
 *
 * @param {ReadonlyArray<RunMethod>} run - The methods of the run, in the order they are computed
 * @returns {{steps: Array<{program: Object, params: Object, inputLengths: Record<string, number>, links: Record<string, {step: number, output: string}>}>,
 *   methods: MethodSteps[]}} `steps`: what `openChain` and `priceChain` take
 */
export function runChain(run) {
  const steps = [];
  /** @type {MethodSteps[]} */
  const methods = [];
  run.forEach(({ method, resolved, shape, reuse = false, feeds = {} }, index) => {
    if (reuse) {
      methods.push({ method: method.id, reuse: true, steps: [], fills: [], empties: [], gives: {} });
      return;
    }
    const own = method.kernel.chain(resolved, shape);
    const first = steps.length;
    const local = own.steps.map(step => ({
      program: step.program,
      params: step.params,
      inputLengths: { ...step.inputLengths },
      links: Object.fromEntries(Object.entries(step.links).map(([input, link]) => [input, { step: first + link.step, output: link.output }])),
    }));
    const fills = [];
    for (const [role, takes] of Object.entries(own.takes)) {
      const step = local[takes.step];
      const feed = feeds[role];
      const maker = feed === undefined ? undefined : methods[feed.method];
      if (feed !== undefined && (maker === undefined || feed.method >= index)) throw new RangeError(`Method '${method.id}' of a run reads its input '${role}' from a method that is not before it in the run.`);
      const made = maker === undefined || maker.reuse ? undefined : maker.gives[feed.output];
      if (feed !== undefined && !maker.reuse && made === undefined) throw new RangeError(`Method '${method.id}' reads its input '${role}' from the output '${feed.output}' of '${maker.method}', which that method's kernel does not give.`);
      for (const [part, input] of Object.entries({ ...takes.parts, ...takes.optional })) {
        if (made === undefined) {
          fills.push({ role, part, step: first + takes.step, input });
        } else if (made.parts[part] !== undefined) {
          step.links[input] = { step: made.step, output: made.parts[part] };
          delete step.inputLengths[input];
        } else if (Object.hasOwn(takes.optional, part)) {
          step.inputLengths[input] = 0;
        } else {
          throw new RangeError(`Method '${method.id}' needs the part '${part}' of its input '${role}', which the output '${feed.output}' of '${maker.method}' does not have.`);
        }
      }
    }
    const empties = [];
    local.forEach((step, at) => {
      for (const [input, length] of Object.entries(step.inputLengths)) {
        if (!Number.isSafeInteger(length) || length < 0) throw new RangeError(`Method '${method.id}': its engine input '${input}' is handed over, so the run says how many elements it holds at most.`);
        const filled = fills.some(fill => fill.step === first + at && fill.input === input);
        if (filled) continue;
        if (length !== 0) throw new RangeError(`Method '${method.id}': nothing fills its engine input '${input}'.`);
        empties.push({ step: first + at, input });
      }
      steps.push(step);
    });
    methods.push({
      method: method.id,
      reuse: false,
      steps: local.map((_, at) => first + at),
      fills,
      empties,
      gives: Object.fromEntries(Object.entries(own.gives).map(([role, gives]) => [role, { step: first + gives.step, parts: { ...gives.parts } }])),
    });
  });
  return { steps, methods };
}

/**
 * The fill of an engine input that holds no element (`MethodSteps.empties`),
 * as `chain.run` takes one: it hands over an empty array of the type the
 * input has.
 *
 * @param {import('../../numerics/engine/handoff.js').ArrayHandoff} target
 * @param {AbortSignal|null} signal
 * @returns {Promise<unknown>}
 */
export function emptyFill(target, signal) {
  return fillHandoff(target, new ELEMENTS[target.type].Type(0), signal);
}

/**
 * The arrays of a method's outputs once its steps ran: by output role, each
 * part as the handoff (or the array) its engine output is.
 *
 * @param {MethodSteps} method - Of `runChain`
 * @param {(step: number) => Record<string, any>} outputsOf - A chain step's outputs (`chain.run`'s `outputs`)
 * @returns {Record<string, Record<string, any>>}
 */
export function arraysOf(method, outputsOf) {
  return Object.fromEntries(Object.entries(method.gives).map(([role, { step, parts }]) => [
    role, Object.fromEntries(Object.entries(parts).map(([part, output]) => [part, outputsOf(step)[output]])),
  ]));
}
