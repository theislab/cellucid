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
 *   to that method's output in the arena; a result read element by element
 *   is linked part by part, each to its maker's output of that role
 *   (`madePart`). Any other input is **filled** by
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
 * - A step that writes an **output stream** says so (`streams: { D: {
 *   output: true } }`), and a later step of the same method that reads it
 *   names it (`streams: { D: { from: { step, stream } } }`): the engine
 *   holds it in the run or keeps it aside, which the run's taker and fill
 *   serve (`MethodSteps.outputStreams`, `streamReads`).
 * - **A ladder** (a method's sweep, `methods/define-method.js`) is one
 *   method of the run whose chain its kernel lays out at every value it
 *   computes (`sweep`: `kernel.sweepChain`), each value's result given its
 *   share of what that chain made by the run (`kernel.sweepSplit`).
 * - **A search** (`search.js`) is one method of a run of its own whose
 *   chain its kernel lays out for what is searched (`search`:
 *   `kernel.searchChain`); it answers numbers and makes no result.
 *   `kernelChain` is the one place a method's own chain is asked for.
 * - An array a kernel hands its chain from the page (`given`) is **filled**
 *   as it is (`MethodSteps.given`): at its own length (`values`: a search's
 *   sides), or, of the cells, at the count the chain is laid out on
 *   (`ofCells`: the codes a plan read of a field, `givenAt`).
 * - **A method's chain in two parts** (`part`: the first step of the second
 *   part). What the steps before it make sizes the steps from it (Palantir's
 *   waypoints, a count known once they are sampled, are the rows of the
 *   shortest paths), so the run opens the second part on a chain of its own
 *   once the first ran, and hands each output of the first part a step of
 *   the second reads over at the length it was made (`partSteps`). A price
 *   plans each part as the run opens it, the second at the lengths the
 *   outputs are declared, the most they can hold, until a run of the same
 *   result has made them (`price.js` `secondPartOf`). A method in two parts is the last of the chain
 *   it runs on (`price.js` `chainSplit`).
 * - **A second part made from what the first made** (`second`: a sample's
 *   cells and genes, known once the first part counted and selected them,
 *   are the sizes and the groups of the second part's programs). Its
 *   kernel lays the second part out at the most each size can be, which
 *   is what a price plans, and says how the run makes it once the first
 *   part ran (`second.make`, of what the method reads of its first part:
 *   `reads`): each step's params where they differ, and the arrays it hands
 *   the second part from the page (`second.inputs`, laid out at the most
 *   they hold). Where the most says nothing of what a run makes (each pair
 *   of genes in each two cell types, of which a table holds the few those
 *   types express), its kernel lays it out at the least instead
 *   (`second.least`), and a price says it is the least a run takes. The run
 *   lays the second part out at what its first made
 *   (`secondPartMade`, `partSteps`). Made of what a run of fewer cells read
 *   (a share's, which lays out the dataset's every cell at the share's
 *   selection: `price.js` `secondPartOf`), it keeps the selection and
 *   scales each count of cells to its own.
 * - An output a method gives or reads is read by the run before the first
 *   step the engine no longer holds it for starts (`outputsLeaving`): the
 *   engine holds an output up to its last reader in the chain, and no
 *   further (`numerics/engine/layout.js` `heldUntil`).
 *
 * `runChain` only plans: it runs nothing and reads nothing. Pure, and
 * importable in Node.
 *
 * @module app/compute/chain
 */

import { fillHandoff, readHandoff } from '../../numerics/engine/handoff.js';
import { ELEMENTS } from '../../numerics/program.js';
import { formatCount, formatCountOf } from '../../utils/format-units.js';
import { ContractError } from '../../utils/errors.js';
import './kernels/index.js';

/**
 * @typedef {Object} RunMethod - One method of a run
 * @property {{id: string, inputs: ReadonlyArray<{role: string}>, outputs: ReadonlyArray<{role: string}>, kernel: {chain: Function, widths?: Function}}} method
 * @property {Object} resolved - Its kernel's `resolve`
 * @property {Object} shape - What its kernel's `chain` reads of the data's size
 * @property {boolean} [reuse] - Its result is kept already: it computes nothing
 * @property {Record<string, {method: number, output: string}>} [feeds] - By input role: the earlier method of the
 *   run (its index) whose output this input reads
 * @property {Record<string, Pass>} [passes] - By pass (`passKey`): how the stream of a matrix and gene set is cut
 * @property {ReadonlyArray<number>|null} [sweep] - The values of a ladder it computes, ascending (`kernel.sweepChain`);
 *   absent or null: one run of its recipe
 * @property {Object|null} [search] - What a search looks for (`kernel.searchChain`, `search.js`); absent or null: no
 *   search
 * @property {string|null} [recipe] - The id of the result it makes (`recipe.js` `recipeId`): what tells this run of
 *   its recipe from another (its params, cells, seed, inputs and keys); absent or null where its steps make no one
 *   result (a ladder, a search)
 */

/**
 * A method's own chain (`kernels/<id>.js` `chain`), a ladder's at the
 * values it computes (`sweepChain`), or a search's (`searchChain`): what the
 * run, its price and its passes all lay out.
 *
 * @param {{method: {kernel: {chain: Function, sweepChain?: Function, searchChain?: Function}}, resolved: Object, shape: Object,
 *   sweep?: ReadonlyArray<number>|null, search?: Object|null}} of
 * @param {Record<string, {width: number|null}>} [fed]
 */
export function kernelChain({ method, resolved, shape, sweep = null, search = null }, fed = {}) {
  if (search !== null) return method.kernel.searchChain(resolved, shape, search, fed);
  return sweep === null ? method.kernel.chain(resolved, shape, fed) : method.kernel.sweepChain(resolved, shape, sweep, fed);
}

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
 * @property {boolean} [atMost] - Whether they are the most they can be, no one knowing its majors yet (`passPlanAtMost`)
 * @property {boolean} permuted - Whether its pass rows are in another order than the scope's
 * @property {number} rows - Its pass rows
 * @property {string} storeKey - The store its majors were read from (`matrixPassMajors`): a fill of another is refused
 * @property {Int32Array|null} genes - The var positions of the genes it holds, ascending; null: every gene
 * @property {Object} facts - The reader's facts of it (`matrixPassFacts`), which its price reads
 * @property {(traversal: number, atMost?: boolean, runBytes?: number) => number} readMs - What reading traversal `traversal` of the
 *   method's first step that reads it takes the reader (a later step's traversals are all later ones: what the first
 *   fetched is kept, where the source keeps it), beside a run that holds `runBytes`
 * @property {string} reads - What it reads, as every pass of the method over the same entries names it: a pass at a gene
 *   selection that names no genes reads the whole matrix, as the pass with no selection does
 * @property {{entries: number, packedBytes: number, exact: boolean, fetches: boolean}} held - What the reader holds of it where the run
 *   holds it packed (`kernel-run.js` `StreamPass`)
 */

/**
 * @typedef {Object} MethodSteps - What one method of a run is in the chain
 * @property {string} method - Its id
 * @property {boolean} reuse
 * @property {number[]} steps - The chain's steps that are its own, in order (none when it is reused)
 * @property {Array<{role: string, part: string, step: number, input: string, pass?: string, reads?: string}>} fills - The engine inputs
 *   to fill, by the method's input role and the part of it (`values`; a graph's `indptr`, `indices`, `data`,
 *   `diagonal`; a gene selection's `positions`; the matrix's stream, `matrix` or `matrix@<genes>`, its `order` and
 *   its cells' stored `totals`), a stream's and an order's with the pass it is of
 * @property {Array<{step: number, input: string}>} empties - The engine inputs handed over with no element (`emptyFill`)
 * @property {Array<{step: number, input: string, values: ArrayLike<number>|null}>} given - The engine inputs its kernel hands
 *   from the page, each filled with its values as they are (`fillHandoff`); null for a chain that is only priced (`givenAt`)
 * @property {Record<string, {step: number, parts: Record<string, string>}>} gives - By output role: the step and
 *   the engine outputs its arrays are read from
 * @property {Record<string, Pass>} passes - By pass (`passKey`): the passes its streams are cut by
 * @property {Record<string, {step: number, output: string}>} reads - By name: the outputs of its steps read into the
 *   page once they ran (`arraysRead`)
 * @property {Record<string, number>} widths - By output role: the columns of each array of rows it makes
 * @property {number|null} part - The chain's step its second part starts at (null: it runs in one part)
 * @property {{least: boolean, inputs: Array<{step: number, input: string}>, make: (read: Record<string, any>) => SecondPart}|null} second -
 *   Of a second part made from what the first made: whether it is laid out at the least a run makes, not at the most
 *   (`least`), the engine inputs of the second part handed from the page, by step of the run's chain, and how its steps
 *   are made of what the method reads of its first part (null: as laid out)
 * @property {Array<{step: number, output: string}>} carries - The outputs of its first part its second part reads:
 *   read into the page before the first part's chain lets them go (`outputsLeaving`), and handed over when the second
 *   part opens (`partSteps`)
 * @property {Array<{step: number, input: string}>} outputStreams - The output streams its steps write, by step and
 *   stream: each handed a taker of its rows, which the engine calls where it keeps the stream aside
 * @property {Array<{step: number, input: string, from: {step: number, stream: string}}>} streamReads - The streams its
 *   steps read of an earlier step's output stream: each filled from what the taker kept, where the engine kept it aside
 */

/**
 * @typedef {Object} SecondPart - A second part as its run makes it of what its first part made (`MethodSteps.second`)
 * @property {Map<number, Object>} params - By step of the run's chain: the params it runs with, where they are not
 *   those it was laid out with
 * @property {Array<{step: number, input: string, values: ArrayLike<number>}>} given - Each input of `second.inputs`,
 *   with the values handed over from the page: no more than it was laid out to hold
 */

/**
 * Where the part `part` of an input lies that the output `made` of an
 * earlier method of the run (`maker`) feeds: a part of that output; else,
 * for a result read element by element (its parts named by its maker's
 * roles), the maker's output of that role, an array of one part, or what
 * the maker reads of its steps into the page (a few numbers a component,
 * linked in the arena as well). Null where the maker makes no such part.
 *
 * @param {MethodSteps} maker
 * @param {{step: number, parts: Record<string, string>}} made
 * @param {string} part
 * @returns {{step: number, output: string}|null}
 */
function madePart(maker, made, part) {
  if (made.parts[part] !== undefined) return { step: made.step, output: made.parts[part] };
  const output = maker.gives[part];
  if (output !== undefined) {
    const arrays = Object.values(output.parts);
    return arrays.length === 1 ? { step: output.step, output: arrays[0] } : null;
  }
  const read = maker.reads[part];
  return read === undefined ? null : { step: read.step, output: read.output };
}

/**
 * The values of an engine input a kernel hands from the page, its length
 * said in the step's `inputLengths`.
 *
 * An array of the cells (`ofCells`: `each` values a cell, one unless said)
 * is as long as the cells the chain is laid out on, whichever those are, and
 * holds the values of those cells or none: null before a plan read them, and
 * on a chain laid out on another count of cells than its plan's
 * (`shape.sizedCells`, `price.js` `plansAt`), which only a price asks for. A
 * step never has the codes of some cells beside the rows of others.
 *
 * @param {{id: string}} method
 * @param {{cells: number, sizedCells?: number}} shape
 * @param {{inputLengths: Record<string, number|null>}} step
 * @param {{input: string, values?: ArrayLike<number>, ofCells?: ArrayLike<number>|null, each?: number}} given
 * @returns {ArrayLike<number>|null}
 */
function givenAt(method, { cells, sizedCells = cells }, { inputLengths }, { input, values, ofCells = null, each = 1 }) {
  const handed = values ?? (sizedCells === cells ? ofCells : null);
  // An array of its own length is as long as its step says, where it says it.
  const length = values === undefined ? cells * each : inputLengths[input] ?? values.length;
  if (handed !== null && handed.length !== length) {
    throw new ContractError('run-given-length', `Method '${method.id}': its engine input '${input}' holds ${formatCountOf(length, 'value')} on ${formatCountOf(cells, 'cell')}, and its kernel hands it ${formatCount(handed.length)}.`);
  }
  inputLengths[input] = length;
  return handed;
}

/**
 * The chain of a run.
 *
 * @param {ReadonlyArray<RunMethod>} run - The methods of the run, in the order they are computed
 * @returns {{steps: Array<{program: Object, params: Object, inputLengths: Record<string, number>, links: Record<string, {step: number, output: string}>,
 *   streams?: Record<string, import('../../numerics/pass/cuts.js').PassCut & {readMs: Pass['readMs'], pass: import('../worker-pool/kernel-run.js').StreamPass}>,
 *   recipe?: import('../worker-pool/kernel-run.js').StepRecipe, wanted: string[]}>,
 *   methods: MethodSteps[]}} `steps`: what `openChain` and `priceChainSteps` take; a step of a method that makes one
 *   result names it and the step's place among the method's own (`recipe`), and each the outputs of it the run reads
 *   into the page (`wanted`, `outputsWanted`)
 */
export function runChain(run) {
  const steps = [];
  /** @type {MethodSteps[]} */
  const methods = [];
  run.forEach(({ method, resolved, shape, reuse = false, feeds = {}, passes = {}, sweep = null, search = null, recipe = null }, index) => {
    const widths = method.kernel.widths?.(resolved, shape) ?? {};
    if (reuse) {
      methods.push({ method: method.id, reuse: true, steps: [], fills: [], empties: [], given: [], gives: {}, passes: {}, reads: {}, widths, part: null, second: null, carries: [], outputStreams: [], streamReads: [] });
      return;
    }
    // The inputs a step of this run makes, each with the columns it is made with (read where it lies).
    /** @type {Record<string, {width: number|null}>} */
    const fed = {};
    for (const [role, feed] of Object.entries(feeds)) {
      const maker = methods[feed.method];
      if (maker !== undefined && feed.method < index && !maker.reuse) fed[role] = { width: maker.widths[feed.output] ?? null };
    }
    const own = kernelChain({ method, resolved, shape, sweep, search }, fed);
    const first = steps.length;
    const fills = [];
    /** @type {MethodSteps['outputStreams']} */
    const outputStreams = [];
    /** @type {MethodSteps['streamReads']} */
    const streamReads = [];
    if (own.part !== undefined && (!Number.isSafeInteger(own.part) || own.part < 1 || own.part >= own.steps.length)) {
      throw new ContractError('chain-second-part-start', `Method '${method.id}': its chain's second part starts at a step after its first and at or before its last, not at ${String(own.part)}.`);
    }
    const second = secondOf(method.id, own, first);
    /** The roles whose matrix an earlier step of this method read already. */
    const read = new Set();
    /** What each stream of this method reads of a matrix (`Pass.reads`), and what an earlier step of it did. */
    const everyRead = own.steps.flatMap(step => Object.values(step.streams ?? {})).filter(spec => spec.matrix !== undefined).map(spec => passes[passKey(spec.matrix, spec.genes)]?.reads);
    const passed = new Set();
    const local = own.steps.map((step, at) => {
      const planned = {
        program: step.program,
        params: step.params,
        inputLengths: { ...step.inputLengths },
        wanted: [],
        links: Object.fromEntries(Object.entries(step.links).map(([input, link]) => [input, { step: first + link.step, output: link.output }])),
      };
      if (recipe !== null) planned.recipe = { id: recipe, step: at };
      if (step.streams === undefined) return planned;
      planned.streams = {};
      for (const [name, spec] of Object.entries(step.streams)) {
        if (spec.output === true) {
          planned.streams[name] = spec.blockRows === undefined ? {} : { blockRows: spec.blockRows };
          outputStreams.push({ step: first + at, input: name });
          continue;
        }
        if (spec.from !== undefined) {
          if (!(spec.from.step < at) || own.steps[spec.from.step]?.streams?.[spec.from.stream]?.output !== true) {
            throw new ContractError('chain-stream-output', `Method '${method.id}': its stream '${name}' reads the output stream '${spec.from.stream}' of its step ${spec.from.step}, which no earlier step of it writes.`);
          }
          const from = { step: first + spec.from.step, stream: spec.from.stream };
          planned.streams[name] = { from };
          streamReads.push({ step: first + at, input: name, from });
          continue;
        }
        const { matrix: role, order, genes = null } = spec;
        const key = passKey(role, genes);
        const pass = passes[key];
        if (pass === undefined) throw new ContractError('chain-stream-matrix', `Method '${method.id}': its stream '${name}' reads the matrix of its input '${role}'${genes === null ? '' : ` at the genes of its input '${genes}'`}, of which the run has no pass.`);
        // A later step's traversals are all later ones: the first step's first traversal fetched what the source keeps.
        const later = read.has(role);
        planned.streams[name] = {
          ...pass.cut, readMs: later ? (t, ...how) => pass.readMs(t + 1, ...how) : pass.readMs,
          pass: { name: `${index}:${pass.reads}`, readers: everyRead.filter(each => each === pass.reads).length, first: !passed.has(pass.reads), ...pass.held },
        };
        passed.add(pass.reads);
        fills.push({ role, part: genes === null ? 'matrix' : `matrix@${genes}`, step: first + at, input: name, pass: key, reads: pass.reads });
        planned.inputLengths[order] = pass.permuted ? pass.rows : 0;
        if (pass.permuted) fills.push({ role, part: 'order', step: first + at, input: order, pass: key });
      }
      for (const { matrix: role } of Object.values(step.streams)) if (role !== undefined) read.add(role);
      return planned;
    });
    for (const [role, taken] of Object.entries(own.takes)) {
      const feed = feeds[role];
      const maker = feed === undefined ? undefined : methods[feed.method];
      if (feed !== undefined && (maker === undefined || feed.method >= index)) throw new ContractError('run-feed-before', `Method '${method.id}' of a run reads its input '${role}' from a method that is not before it in the run.`);
      const made = maker === undefined || maker.reuse ? undefined : maker.gives[feed.output];
      if (feed !== undefined && !maker.reuse && made === undefined) throw new ContractError('run-feed-output', `Method '${method.id}' reads its input '${role}' from the output '${feed.output}' of '${maker.method}', which that method's kernel does not give.`);
      for (const takes of Array.isArray(taken) ? taken : [taken]) {
        const step = local[takes.step];
        for (const [part, input] of Object.entries({ ...takes.parts, ...takes.optional })) {
          const source = made === undefined ? null : madePart(maker, made, part);
          if (made === undefined) {
            fills.push({ role, part, step: first + takes.step, input });
          } else if (source !== null) {
            step.links[input] = source;
            delete step.inputLengths[input];
          } else if (Object.hasOwn(takes.optional, part)) {
            step.inputLengths[input] = 0;
          } else {
            throw new ContractError('run-feed-part', `Method '${method.id}' needs the part '${part}' of its input '${role}', which the output '${feed.output}' of '${maker.method}' does not have.`);
          }
        }
      }
    }
    const reads = Object.fromEntries(Object.entries(own.reads ?? {}).map(([name, { step, output }]) => [name, { step: first + step, output }]));
    for (const [role, gives] of Object.entries(own.gives)) {
      const both = Object.entries(own.reads ?? {}).find(([, each]) => each.step === gives.step && Object.values(gives.parts).includes(each.output));
      if (both !== undefined) throw new ContractError('run-output-twice', `Method '${method.id}' reads its output '${both[1].output}' into the page (${both[0]}) and gives it as '${role}': an array handed over crosses once.`);
    }
    const empties = [];
    const given = (own.given ?? []).map(each => ({ step: first + each.step, input: each.input, values: givenAt(method, shape, local[each.step], each) }));
    local.forEach((step, at) => {
      for (const [input, length] of Object.entries(step.inputLengths)) {
        if (!Number.isSafeInteger(length) || length < 0) throw new ContractError('run-engine-input-length', `Method '${method.id}': its engine input '${input}' is handed over, so the run says how many elements it holds at most.`);
        const filled = fills.some(fill => fill.step === first + at && fill.input === input) || given.some(each => each.step === first + at && each.input === input)
          || (second?.inputs.some(each => each.step === first + at && each.input === input) ?? false);
        if (filled) continue;
        if (length !== 0) throw new ContractError('run-engine-input-filled', `Method '${method.id}': nothing fills its engine input '${input}'.`);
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
      given,
      gives: Object.fromEntries(Object.entries(own.gives).map(([role, gives]) => [role, { step: first + gives.step, parts: { ...gives.parts } }])),
      passes,
      reads,
      widths,
      part: own.part === undefined ? null : first + own.part,
      second,
      carries: carriesOf(local, first, own.part === undefined ? null : first + own.part),
      outputStreams,
      streamReads,
    });
    for (const { step, output } of outputsWanted(methods[methods.length - 1])) steps[step].wanted.push(output);
  });
  return { steps, methods };
}

/**
 * The outputs of a method's first part that steps of its second part link to,
 * each once (none for a method in one part).
 *
 * @param {ReadonlyArray<{links: Record<string, {step: number, output: string}>}>} local - Its steps, from the run's
 *   chain step `first` on, their links counted in the run's chain
 * @param {number} first
 * @param {number|null} part - The chain's step its second part starts at
 * @returns {Array<{step: number, output: string}>}
 */
function carriesOf(local, first, part) {
  if (part === null) return [];
  const carries = [];
  for (const step of local.slice(part - first)) {
    for (const { step: from, output } of Object.values(step.links)) {
      if (from < part && !carries.some(each => each.step === from && each.output === output)) carries.push({ step: from, output });
    }
  }
  return carries;
}

/**
 * A kernel's second part made from its first (`own.second`: `{least, inputs, make}`,
 * by step of its own chain) checked and counted in the run's chain from
 * `first`, or null where its chain gives none. Each input it hands from the
 * page is of a step of the second part, laid out at the most it holds; what
 * `make` answers is checked against that when the run makes it
 * (`secondPartMade`).
 *
 * @param {string} id - The method's
 * @param {{steps: ReadonlyArray<{inputLengths: Record<string, number>}>, part?: number, second?: {least?: boolean, inputs: Array<{step: number, input: string}>,
 *   make: (read: Record<string, any>) => {params?: Record<number, Object>, given?: Array<{step: number, input: string, values: ArrayLike<number>}>}}}} own
 * @param {number} first - The run's chain's step its first step is
 * @returns {MethodSteps['second']}
 */
function secondOf(id, own, first) {
  if (own.second === undefined) return null;
  const said = `its chain's second part is made from its first as second: {least, inputs: [{step, input}], make(read)}, whether it is laid out at the least a run makes, and the inputs of steps of its second part it hands from the page, laid out at the most they hold`;
  const { least = false, inputs, make } = own.second ?? {};
  if (own.part === undefined || typeof least !== 'boolean' || !Array.isArray(inputs) || typeof make !== 'function') throw new ContractError('part-inputs-shape', `Method '${id}': ${said}, of a chain in two parts.`);
  for (const { step, input } of inputs) {
    if (!(step >= own.part && step < own.steps.length) || !Number.isSafeInteger(own.steps[step].inputLengths[input])) throw new ContractError('part-input-step', `Method '${id}': ${said}; its input '${input}' of step ${String(step)} is not one.`);
  }
  return {
    least,
    inputs: inputs.map(({ step, input }) => ({ step: first + step, input })),
    make: read => {
      const made = make(read);
      const params = new Map(Object.entries(made.params ?? {}).map(([step, value]) => [first + Number(step), value]));
      const given = (made.given ?? []).map(({ step, input, values }) => ({ step: first + step, input, values }));
      for (const step of params.keys()) if (!(step >= first + own.part && step < first + own.steps.length)) throw new ContractError('part-params-step', `Method '${id}': its second part made params for step ${step - first}, which is not one of it.`);
      const handed = inputs.map(({ step, input }) => `${first + step}:${input}`);
      const handing = given.map(({ step, input }) => `${step}:${input}`);
      if (handed.length !== handing.length || handed.some(key => !handing.includes(key))) throw new ContractError('part-handed', `Method '${id}': its second part hands the inputs ${handing.join(', ')} from the page, where its chain laid out ${handed.join(', ')}.`);
      return { params, given };
    },
  };
}

/**
 * How the run makes a method's second part of what its first part made
 * (`MethodSteps.second`), or null where it is made as laid out: its kernel's
 * `make` of what the method reads of its first part (`reads` of steps
 * before the part), each read into the page by then (`outputsWanted`).
 *
 * @param {MethodSteps} method - Of `runChain`
 * @param {(step: number) => Record<string, any>} outputsOf - A chain step's outputs, read into the page
 * @returns {SecondPart|null}
 */
export function secondPartMade(method, outputsOf) {
  if (method.second === null) return null;
  const read = {};
  for (const [name, { step, output }] of Object.entries(method.reads)) {
    if (step >= /** @type {number} */ (method.part)) continue;
    const array = outputsOf(step)[output];
    if (!ArrayBuffer.isView(array)) throw new ContractError('part-made-read', `Method '${method.method}': its second part is made of '${name}', which is not read into the page yet.`);
    read[name] = array;
  }
  return method.second.make(read);
}

/**
 * What a method gives or reads (`MethodSteps.gives`, `reads`) of the steps
 * before step `at` that the engine holds no longer once step `at` starts:
 * its caller reads these before then. The engine holds an output up to its
 * last reader and no further (`heldUntil`, the open chain's: `numerics/engine/layout.js`).
 * What a second part reads of its first (`MethodSteps.carries`) is read the
 * same way: the first part's chain holds none of the second's steps
 * (`openingSteps`), so it lets an output go after its last reader there.
 *
 * @param {MethodSteps} method - Of `runChain`
 * @param {number} at - A step of it, of the run's chain
 * @param {(step: number, output: string) => number} heldUntil - By an output of the run's chain: the last step that
 *   starts with it held (`heldOn`)
 * @returns {Array<{step: number, output: string}>}
 */
export function outputsLeaving(method, at, heldUntil) {
  return outputsWanted(method).filter(({ step, output }) => step < at && heldUntil(step, output) < at);
}

/**
 * The outputs of a method's steps its run reads into the page, each once:
 * what it gives and reads (`MethodSteps.gives`, `reads`) and what its second
 * part reads of its first (`carries`).
 *
 * @param {MethodSteps} method - Of `runChain`
 * @returns {Array<{step: number, output: string}>}
 */
export function outputsWanted(method) {
  const wanted = [
    ...Object.values(method.gives).flatMap(({ step, parts }) => Object.values(parts).map(output => ({ step, output }))),
    ...Object.values(method.reads),
    ...method.carries,
  ];
  return wanted.filter(({ step, output }, index) => wanted.findIndex(other => other.step === step && other.output === output) === index);
}

/**
 * The steps a run opens its chain with: all of them, or, where its last
 * method runs in two parts, those before the second (`partSteps` opens the
 * rest once the first ran). A first part then holds its own steps' bytes and
 * none of the second's.
 *
 * @template Step
 * @param {{steps: ReadonlyArray<Step>, methods: ReadonlyArray<MethodSteps>}} planned - `runChain`'s
 * @returns {ReadonlyArray<Step>}
 */
export function openingSteps({ steps, methods }) {
  const part = methods.at(-1)?.part ?? null;
  return part === null ? steps : steps.slice(0, part);
}

/**
 * `outputsLeaving`'s `heldUntil` for a run on `chain`, which runs the run's
 * steps from `offset` on (a method's second part opens a chain of its own:
 * `partSteps`): an output of a step before it was read into the page when
 * it opened, and is held for ever.
 *
 * @param {{heldUntil: (step: number, output: string) => number}} chain - An open chain (`kernel-run.js` `openChain`)
 * @param {number} offset
 * @returns {(step: number, output: string) => number}
 */
export function heldOn(chain, offset) {
  return (step, output) => (step < offset ? Infinity : offset + chain.heldUntil(step - offset, output));
}

/**
 * The steps of a method's second part (`MethodSteps.part`) as a chain of
 * their own, from the steps of the run's chain (`runChain`): each step's
 * links among them counted from the part's first step; a link to an output
 * of a step before it becomes an input of the length that output was made
 * (`madeLength`), which the run hands over (`carried`); a stream read of an
 * output stream of the part counted the same way. A second part made from
 * the first (`made`, `secondPartMade`) runs each step at the params made
 * for it, and each input handed from the page at the length it is handed;
 * without it (a price, before the first part ran), as laid out.
 *
 * @param {ReadonlyArray<{program: Object, params: Object, inputLengths: Record<string, number>, links: Record<string, {step: number, output: string}>, streams?: Record<string, any>}>} chainSteps - `runChain`'s `steps`
 * @param {MethodSteps} method - Of `runChain`, in two parts
 * @param {(from: {step: number, output: string}) => number} madeLength - The elements an output of the first part holds as it was made
 * @param {SecondPart|null} [made]
 * @returns {{steps: Array<Object>, carried: Array<{step: number, input: string, from: {step: number, output: string}}>,
 *   given: SecondPart['given']}} `steps`: of the second part, counted from its first; `carried`: by step of the run's
 *   chain and input, the output of the first part it is handed; `given`: what it is handed from the page
 */
export function partSteps(chainSteps, method, madeLength, made = null) {
  const { part } = method;
  if (part === null) throw new ContractError('chain-one-part', `Method '${method.method}' runs in one part.`);
  const carried = [];
  const given = made?.given ?? [];
  const steps = method.steps.filter(at => at >= part).map(at => {
    const step = chainSteps[at];
    const inputLengths = { ...step.inputLengths };
    for (const each of given.filter(one => one.step === at)) {
      if (!(each.values.length <= inputLengths[each.input])) {
        throw new ContractError('part-handed-length', `Method '${method.method}': its second part hands '${each.input}' ${formatCountOf(each.values.length, 'element')}, laid out to hold at most ${inputLengths[each.input]}.`);
      }
      inputLengths[each.input] = each.values.length;
    }
    const links = {};
    for (const [input, link] of Object.entries(step.links)) {
      if (link.step >= part) {
        links[input] = { step: link.step - part, output: link.output };
        continue;
      }
      inputLengths[input] = madeLength(link);
      carried.push({ step: at, input, from: link });
    }
    const streams = step.streams === undefined ? undefined : Object.fromEntries(Object.entries(step.streams).map(([name, stream]) => {
      if (stream.from === undefined) return [name, stream];
      if (stream.from.step < part) throw new ContractError('chain-stream-first-part', `Method '${method.method}': its stream '${name}' reads an output stream of its first part, which ends before the second opens.`);
      return [name, { ...stream, from: { step: stream.from.step - part, stream: stream.from.stream } }];
    }));
    return { ...step, params: made?.params.get(at) ?? step.params, inputLengths, links, ...(streams === undefined ? {} : { streams }) };
  });
  return { steps, carried, given };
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
