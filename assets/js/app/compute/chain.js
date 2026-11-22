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
 * - A step that reads the expression matrix as a stream says so
 *   (`streams`: by stream, the method's `expression` input whose matrix it
 *   is, the step's input that takes the pass's order, and the method's
 *   `genes` input whose genes the stream holds, else every gene): the
 *   stream is cut as its **pass** says (one a matrix and gene set,
 *   `passKey`; `price.js` `passesOf`: from the reader's facts for a price,
 *   from the matrix's majors for a run), and filled by whoever opened the
 *   chain, block by block. The order input holds the scope row of each
 *   pass row where the pass is permuted, and no element where it is not.
 * - An input a method's kernel takes in several steps lists them
 *   (`takes[role]` a list); each is filled, or linked, alike.
 * - What a method's kernel **reads** of its own outputs (`reads`: a few
 *   numbers a component, the loadings of its genes) is read into the page
 *   once its steps ran (`arraysRead`), before its elements and its summary
 *   are made from them. Nothing is both read and given: a handed-over
 *   output crosses once.
 * - A kernel is told which of its inputs a step of the run makes, with the
 *   columns of what it makes (`fed`): a step that would overwrite a fed
 *   array, or read fewer columns of it than were made, reads a copy of its
 *   own (`numerics/programs/latent-columns.js`).
 *
 * `runChain` only plans: it runs nothing and reads nothing. Pure, and
 * importable in Node.
 *
 * @module app/compute/chain
 */

import { fillHandoff, readHandoff } from '../../numerics/engine/handoff.js';
import { ELEMENTS } from '../../numerics/program.js';

/**
 * @typedef {Object} RunMethod - One method of a run
 * @property {{id: string, inputs: ReadonlyArray<{role: string}>, outputs: ReadonlyArray<{role: string}>, kernel: {chain: Function, widths?: Function}}} method
 * @property {Object} resolved - Its kernel's `resolve`
 * @property {Object} shape - What its kernel's `chain` reads of the data's size
 * @property {boolean} [reuse] - Its result is kept already: it computes nothing
 * @property {Record<string, {method: number, output: string}>} [feeds] - By input role: the earlier method of the
 *   run (its index) whose output this input reads
 * @property {Record<string, Pass>} [passes] - By pass (`passKey`): how the stream of a matrix and gene set is cut
 */

/**
 * The name of the pass a stream reads: the method's `expression` input
 * whose matrix it is, and the `genes` input whose genes it holds (none:
 * every gene of the matrix's axis).
 *
 * @param {string} matrix - An `expression` input's role
 * @param {string|null|undefined} genes - A `genes` input's role
 */
export const passKey = (matrix, genes) => (genes === null || genes === undefined ? matrix : `${matrix}@${genes}`);

/**
 * @typedef {Object} Pass - How a run reads one matrix as a stream
 * @property {import('../../numerics/pass/cuts.js').PassCut} cut - Its blocks (`passPlan`)
 * @property {boolean} permuted - Whether its pass rows are in another order than the scope's
 * @property {number} rows - Its pass rows
 * @property {string} storeKey - The store its majors were read from (`matrixPassMajors`): a fill of another is refused
 * @property {Int32Array|null} genes - The var positions of the genes it holds, ascending; null: every gene
 * @property {Object} facts - The reader's facts of it (`matrixPassFacts`), which its price reads
 * @property {(traversal: number) => number} readMs - What reading traversal `traversal` of the method's first step
 *   that reads it takes the reader (a later step's traversals are all later ones: what the first fetched is kept,
 *   where the source keeps it)
 */

/**
 * @typedef {Object} MethodSteps - What one method of a run is in the chain
 * @property {string} method - Its id
 * @property {boolean} reuse
 * @property {number[]} steps - The chain's steps that are its own, in order (none when it is reused)
 * @property {Array<{role: string, part: string, step: number, input: string, pass?: string}>} fills - The engine inputs
 *   to fill, by the method's input role and the part of it (`values`; a graph's `indptr`, `indices`, `data`,
 *   `diagonal`; a gene selection's `positions`; the matrix's stream, `matrix` or `matrix@<genes>`, its `order` and
 *   its cells' stored `totals`), a stream's and an order's with the pass it is of
 * @property {Array<{step: number, input: string}>} empties - The engine inputs handed over with no element (`emptyFill`)
 * @property {Record<string, {step: number, parts: Record<string, string>}>} gives - By output role: the step and
 *   the engine outputs its arrays are read from
 * @property {Record<string, Pass>} passes - By pass (`passKey`): the passes its streams are cut by
 * @property {Record<string, {step: number, output: string}>} reads - By name: the outputs of its steps read into the
 *   page once they ran (`arraysRead`)
 * @property {Record<string, number>} widths - By output role: the columns of each array of rows it makes
 */

/**
 * The chain of a run.
 *
 * @param {ReadonlyArray<RunMethod>} run - The methods of the run, in the order they are computed
 * @returns {{steps: Array<{program: Object, params: Object, inputLengths: Record<string, number>, links: Record<string, {step: number, output: string}>,
 *   streams?: Record<string, import('../../numerics/pass/cuts.js').PassCut & {readMs: Pass['readMs']}>}>,
 *   methods: MethodSteps[]}} `steps`: what `openChain` and `priceChain` take
 */
export function runChain(run) {
  const steps = [];
  /** @type {MethodSteps[]} */
  const methods = [];
  run.forEach(({ method, resolved, shape, reuse = false, feeds = {}, passes = {} }, index) => {
    const widths = method.kernel.widths?.(resolved, shape) ?? {};
    if (reuse) {
      methods.push({ method: method.id, reuse: true, steps: [], fills: [], empties: [], gives: {}, passes: {}, reads: {}, widths });
      return;
    }
    // The inputs a step of this run makes, each with the columns it is made with (read where it lies).
    const fed = {};
    for (const [role, feed] of Object.entries(feeds)) {
      const maker = methods[feed.method];
      if (maker !== undefined && feed.method < index && !maker.reuse) fed[role] = { width: maker.widths[feed.output] ?? null };
    }
    const own = method.kernel.chain(resolved, shape, fed);
    const first = steps.length;
    const fills = [];
    /** The roles whose matrix an earlier step of this method read already. */
    const read = new Set();
    const local = own.steps.map((step, at) => {
      const planned = {
        program: step.program,
        params: step.params,
        inputLengths: { ...step.inputLengths },
        links: Object.fromEntries(Object.entries(step.links).map(([input, link]) => [input, { step: first + link.step, output: link.output }])),
      };
      if (step.streams === undefined) return planned;
      planned.streams = {};
      for (const [name, { matrix: role, order, genes = null }] of Object.entries(step.streams)) {
        const key = passKey(role, genes);
        const pass = passes[key];
        if (pass === undefined) throw new RangeError(`Method '${method.id}': its stream '${name}' reads the matrix of its input '${role}'${genes === null ? '' : ` at the genes of its input '${genes}'`}, of which the run has no pass.`);
        // A later step's traversals are all later ones: the first step's first traversal fetched what the source keeps.
        const later = read.has(role);
        planned.streams[name] = { ...pass.cut, readMs: later ? t => pass.readMs(t + 1) : pass.readMs };
        fills.push({ role, part: genes === null ? 'matrix' : `matrix@${genes}`, step: first + at, input: name, pass: key });
        planned.inputLengths[order] = pass.permuted ? pass.rows : 0;
        if (pass.permuted) fills.push({ role, part: 'order', step: first + at, input: order, pass: key });
      }
      for (const { matrix: role } of Object.values(step.streams)) read.add(role);
      return planned;
    });
    for (const [role, taken] of Object.entries(own.takes)) {
      const feed = feeds[role];
      const maker = feed === undefined ? undefined : methods[feed.method];
      if (feed !== undefined && (maker === undefined || feed.method >= index)) throw new RangeError(`Method '${method.id}' of a run reads its input '${role}' from a method that is not before it in the run.`);
      const made = maker === undefined || maker.reuse ? undefined : maker.gives[feed.output];
      if (feed !== undefined && !maker.reuse && made === undefined) throw new RangeError(`Method '${method.id}' reads its input '${role}' from the output '${feed.output}' of '${maker.method}', which that method's kernel does not give.`);
      for (const takes of Array.isArray(taken) ? taken : [taken]) {
        const step = local[takes.step];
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
    }
    const reads = Object.fromEntries(Object.entries(own.reads ?? {}).map(([name, { step, output }]) => [name, { step: first + step, output }]));
    for (const [role, gives] of Object.entries(own.gives)) {
      const both = Object.entries(own.reads ?? {}).find(([, each]) => each.step === gives.step && Object.values(gives.parts).includes(each.output));
      if (both !== undefined) throw new RangeError(`Method '${method.id}' reads its output '${both[1].output}' into the page (${both[0]}) and gives it as '${role}': an array handed over crosses once.`);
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
      passes,
      reads,
      widths,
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

/**
 * What a method reads of its own outputs (`MethodSteps.reads`), read into
 * the page once its steps ran: by name, each a typed array of its own.
 *
 * @param {MethodSteps} method - Of `runChain`
 * @param {(step: number) => Record<string, any>} outputsOf - A chain step's outputs (`chain.run`'s `outputs`)
 * @param {AbortSignal|null} [signal] - Stops a read over a port
 * @returns {Promise<Record<string, any>>}
 */
export async function arraysRead(method, outputsOf, signal = null) {
  const entries = await Promise.all(Object.entries(method.reads).map(async ([name, { step, output }]) => {
    const handoff = outputsOf(step)[output];
    return [name, ArrayBuffer.isView(handoff) ? handoff : await readHandoff(handoff, signal)];
  }));
  return Object.fromEntries(entries);
}
