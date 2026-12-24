/**
 * The examples of Compute's kernels (`kernel.examples`,
 * `app/compute/methods/define-method.js`), as runs of the whole method: an
 * example resolved from its options on its shape, as the page resolves a
 * plan (`exampleEntry`); run through the page's own engine path
 * (`runOnChain`: the chain `app/compute/chain.js` plans, opened by
 * `app/worker-pool/kernel-run.js` `openChain` on the page's worker pool,
 * each input filled from the arrays the example draws, the rows of an
 * `obsm` element as the reader hands them over (`fillRowsBackwards`), a
 * matrix as the blocks of `numerics/pass/blocks.js` `blocksOf`, then the
 * kernel's
 * `elements` and `summary` as `app/compute/run.js` takes them (the
 * outputs it gives handed over as the engine made them, each read as the
 * store reads it once the elements are made, `madeOfHanded`): an output
 * stream the engine keeps aside taken into this thread and read back from
 * it, a method in two parts run on two chains, the second handed what it
 * reads of the first at the length it was made); and said as
 * the digests of every element and the summary (`recordOf`), which a run
 * elsewhere is compared with.
 *
 * It imports only the app's modules, so a page imports it as well as Node:
 * `tests/compute-kernel-examples.mjs` runs it on Node's threads, and
 * `tests/browser/compute-determinism-*.spec.mjs` in each engine.
 */
import { arraysOf, arraysRead, emptyFill, heldOn, openingSteps, outputsLeaving, outputsWanted, partSteps, runChain, secondPartMade } from '../../assets/js/app/compute/chain.js';
import { elementsOf, keysAt, outputsOf, summaryOf } from '../../assets/js/app/compute/methods/define-method.js';
import { medianInPlace } from '../../assets/js/numerics/order-stats.js';
import { passGenesOf, readsObsmRows } from '../../assets/js/app/compute/price.js';
import { openChain } from '../../assets/js/app/worker-pool/kernel-run.js';
import { isHandoff } from '../../assets/js/data/kept/computed-format.js';
import { openTarget } from '../../assets/js/data/kept/handoff.js';
import { fillHandoff, fillStream, heldRows, readHandoff, rowsSource } from '../../assets/js/numerics/engine/handoff.js';
import { blocksOf } from '../../assets/js/numerics/pass/blocks.js';
import { BY_CELLS } from '../../assets/js/numerics/pass/cuts.js';
import { makeStream } from '../../assets/js/numerics/rng.js';
import { sha256Hex } from '../../assets/js/utils/sha256.js';

/** The seed every example is drawn from. */
export const EXAMPLE_SEED = 1;

/** An entry as the plan its passes are read of: a ladder's values, which an entry lists bare, where a plan says them. */
export const entryPlan = entry => ({ ...entry, sweep: entry.sweep === undefined ? undefined : { values: entry.sweep } });

/**
 * One example of `method` as a run's entry (`compute-inline.mjs`
 * `computeInline` takes it, and so does `runOnChain`): its options over the
 * defaults, resolved by the kernel on the example's shape, the keys it
 * writes, and by input role the input read, the parts handed over and what
 * the fill answers beside them. `orientation`: a matrix read by cells (the
 * default) or by genes.
 *
 * @param {Object} method - Of `METHODS`
 * @param {{name: string, params: Object, run: Function}} example
 * @param {{orientation?: number}} [how]
 */
export function exampleEntry(method, example, { orientation = BY_CELLS } = {}) {
  const { shape, inputs } = example.run(makeStream(EXAMPLE_SEED));
  const asked = { ...method.options.defaults(), ...example.params };
  const resolved = method.kernel.resolve(asked, shape);
  const keys = keysAt(method, { params: { ...asked, ...resolved.params } }).written;
  const read = {};
  const arrays = {};
  const answers = {};
  for (const [role, { parts, answers: said, columns, ...input }] of Object.entries(inputs)) {
    read[role] = { ...input, columns: columns ?? resolved.columns[role] ?? null };
    arrays[role] = parts.matrix === undefined ? { ...parts } : { ...parts, orientation };
    // A latent read at some of its columns is handed over as those columns of each row, as the reader fills it.
    const kind = method.inputs.find(each => each.role === role)?.kind;
    if (kind === 'latent' && read[role].columns !== null) arrays[role].values = columnsOf(parts.values, shape.latents?.[role]?.width ?? shape.width, read[role].columns);
    if (said !== undefined) answers[role] = said;
  }
  return { method, resolved, shape, keys, inputs: read, arrays, answers };
}

/** Columns `[from, to)` of each row of a latent of `width` columns. */
function columnsOf(values, width, [from, to]) {
  const rows = values.length / width;
  const out = new values.constructor(rows * (to - from));
  for (let row = 0; row < rows; row++) out.set(values.subarray(row * width + from, row * width + to), row * (to - from));
  return out;
}

/** Every example of every method: `[method, example]`, in the order of `methods` and of each kernel's list. */
export const examplesOf = methods => methods.flatMap(method => (method.kernel.examples ?? []).map(example => [method, example]));

/**
 * The stream of each pass of `entry`'s method over the matrix it holds,
 * cut to `slotEntries` a block (the cut's own when not said): by pass
 * (`chain.js` `passKey`), the block source and the pass the chain plans by.
 */
function examplePasses(entry, slotEntries) {
  const role = entry.method.inputs.find(input => input.kind === 'expression')?.role;
  const sources = {};
  const passes = {};
  if (role === undefined) return { sources, passes };
  for (const [key, { genes, matrix: of }] of passGenesOf(entryPlan(entry))) {
    const { matrix, orientation = BY_CELLS } = entry.arrays[of];
    const positions = genes === null ? null : entry.arrays[genes]?.positions ?? null;
    const source = blocksOf(matrix, {
      orientation, genes: positions ?? undefined,
      ...(slotEntries === undefined ? {} : { slotEntries, unitEntries: Math.max(1, Math.floor(slotEntries / 8)) }),
    });
    sources[key] = source;
    passes[key] = { cut: { integers: source.integers, plan: source.plan }, rows: matrix.rows, permuted: false, storeKey: 'stored', genes: positions, facts: null, readMs: () => 0 };
  }
  return { sources, passes };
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
 * What a run of `method` made of `context` (`app/compute/run.js` takes the
 * same): its elements and summary, with what the store says of each
 * categorical.
 *
 * @param {Object} method
 * @param {Object} context - What its kernel makes them of (`run.js` `madeContext`)
 * @returns {{elements?: Object[], summary?: Object, ended: Object|null}}
 */
export function madeOf(method, context) {
  return madeOfElements(method, context, elementsOf(method, context));
}

/** A run's elements, and its summary with what the store says of each categorical (`madeOf`). */
function madeOfElements(method, context, elements) {
  // The elements are in the order of the outputs the recipe writes.
  const about = Object.fromEntries(outputsOf(method, context.resolved.params).map((output, at) => [output.role, aboutOf(elements[at])]));
  return { elements, summary: summaryOf(method, { ...context, medians: mediansHere(method.kernel, context.read), about }), ended: null };
}

/**
 * The medians a kernel's summary takes of what its run read (`kernel.medians`), as the page's run selects them on an
 * analysis worker (`app/compute/order-statistics.js` `mediansOf`): here on this thread, the same order statistics of
 * each named read's finite values.
 */
function mediansHere(kernel, read) {
  const medians = {};
  for (const name of kernel.medians ?? []) {
    if (read?.[name] === undefined) continue;
    const finite = Float64Array.from(read[name]).filter(Number.isFinite);
    medians[name] = medianInPlace(finite, finite.length);
  }
  return medians;
}

/** A value with every handoff in it read once (`read`, by its port), one two elements are made of too, as the store reads what a run hands it. */
async function readHanded(value, read) {
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return value;
  if (isHandoff(value)) {
    if (!read.has(value.port)) read.set(value.port, readHandoff(value, null));
    return read.get(value.port);
  }
  if (Array.isArray(value)) return Promise.all(value.map(item => readHanded(item, read)));
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = await readHanded(item, read);
  return out;
}

/**
 * `madeOf` of a run on the engine, as `app/compute/run.js` stores one: the
 * kernel makes its elements of the outputs as the engine handed them over
 * (a kernel that reads an output's values in the page declares it among
 * its `reads`), and the store reads each handoff of them.
 */
async function madeOfHanded(method, context) {
  const elements = [];
  const read = new Map();
  for (const element of elementsOf(method, context)) elements.push(await readHanded(element, read));
  return madeOfElements(method, context, elements);
}

/** The rows of a piece of `fillRowsBackwards`: a few, so that an example's array is several pieces. */
const ROWS_A_PIECE = 64;

/**
 * Hand over the rows of an `obsm` element, `array` of one row a cell, as the
 * reader hands them (`data/anndata/reader/compute-reads.js` `fillObsmRows`):
 * whole rows of the element's width, each piece naming the rows it holds,
 * the last rows first; refused where the target's rows are of another width.
 */
async function fillRowsBackwards(target, array, cells, stop) {
  const width = array.length / cells;
  if (target.length !== array.length || (target.row ?? 1) !== width) {
    throw new RangeError(`${cells} rows of ${width} values are handed over; the array given holds ${target.length} values in rows of ${target.row ?? 1}.`);
  }
  const out = openTarget(target, stop);
  for (let end = cells; end > 0; end -= ROWS_A_PIECE) {
    const first = Math.max(0, end - ROWS_A_PIECE);
    await out.writeRows(Uint32Array.from({ length: end - first }, (_, row) => first + row), array.subarray(first * width, end * width));
  }
  await out.end(array.length);
}

/**
 * Run `entry` on the page's engine: its chain opened on the worker pool
 * (as many workers as the machine held gives it, on the transport the page
 * has), each step's inputs filled from the entry's arrays, the outputs read
 * into this thread; then the kernel's elements and summary, or what ended
 * it.
 *
 * @param {ReturnType<typeof exampleEntry>} entry
 * @param {{slotEntries?: number}} [how] - The entries a block of a stream holds
 * @returns {Promise<{elements?: Object[], summary?: Object, rungs?: Array<Object>, ended: Object|null, workers: number, transport: string}>}
 */
export async function runOnChain(entry, { slotEntries } = {}) {
  const { sources, passes } = examplePasses(entry, slotEntries);
  const plan = runChain([{ ...entry, passes }]);
  const [steps] = plan.methods;
  let chain = await openChain(openingSteps(plan));
  /** The run's chain's step the open chain's first step is: a method's second part opens a chain of its own. */
  let offset = 0;
  /** The inputs of the second part handed over from the first. */
  let carried = [];
  /** What the second part is handed from the page, made of what the first made (`secondPartMade`). */
  let fromPage = [];
  /** By `<step>:<stream>`: the rows of an output stream the engine kept aside, taken into this thread. */
  const kept = new Map();
  try {
    const outputs = new Map();
    const summaries = [];
    const filled = {};
    let made = null;
    for (const at of steps.steps) {
      if (at === steps.part) {
        // What the run reads of the first part read into this thread, as the run reads it: its chain closes.
        const wanted = outputsWanted(steps);
        for (const first of steps.steps.filter(step => step < steps.part)) {
          const read = {};
          for (const [name, handoff] of Object.entries(outputs.get(first))) {
            if (wanted.some(each => each.step === first && each.output === name)) read[name] = ArrayBuffer.isView(handoff) ? handoff : await readHandoff(handoff, null);
          }
          outputs.set(first, read);
        }
        const part = partSteps(plan.steps, steps, from => outputs.get(from.step)[from.output].length, secondPartMade(steps, step => outputs.get(step)));
        await chain.close();
        chain = await openChain(part.steps);
        offset = steps.part;
        carried = part.carried;
        fromPage = part.given;
      } else {
        // What the method gives or reads that the engine holds no longer once this step starts.
        for (const { step, output } of outputsLeaving(steps, at, heldOn(chain, offset))) {
          const made = outputs.get(step);
          if (!ArrayBuffer.isView(made[output])) outputs.set(step, { ...made, [output]: await readHandoff(made[output], null) });
        }
      }
      const inputs = {};
      for (const piece of carried.filter(each => each.step === at)) {
        const array = outputs.get(piece.from.step)[piece.from.output];
        inputs[piece.input] = (target, stop) => fillHandoff(target, array, stop);
      }
      for (const output of steps.outputStreams.filter(each => each.step === at)) {
        inputs[output.input] = (handoff, stop) => readHandoff(handoff, stop).then(rows => kept.set(`${at}:${output.input}`, rows));
      }
      for (const read of steps.streamReads.filter(each => each.step === at)) {
        inputs[read.input] = (target, stop) => {
          const rows = kept.get(`${read.from.step}:${read.from.stream}`);
          const { head, parts } = target.wire;
          return fillStream(target, rowsSource(heldRows(rows, target.cut.integers.row), target.cut, { head, rows: Object.keys(parts).find(name => name !== head) }), stop);
        };
      }
      for (const fill of steps.fills.filter(each => each.step === at)) {
        if (fill.pass !== undefined && fill.part !== 'order') {
          const source = sources[fill.pass];
          inputs[fill.input] = (target, stop) => fillStream(target, source, stop);
          filled[fill.role] = { ...filled[fill.role], [fill.part]: { entries: source.integers.entries, rounded: 0 } };
          continue;
        }
        const given = entry.arrays[fill.role]?.[fill.part];
        const array = given ?? (fill.part === 'positions' ? Int32Array.from({ length: entry.shape.expression.genes }, (_, gene) => gene) : undefined);
        // An input the run read nothing of (no labeling named) is handed over empty, as the page's run hands it
        // (`run.js`, `emptyFill`).
        if (array === undefined && entry.inputs[fill.role]?.key === null) {
          inputs[fill.input] = emptyFill;
          continue;
        }
        if (array === undefined) throw new Error(`${entry.method.id}: its example gives no array for the part '${fill.part}' of its input '${fill.role}'.`);
        // An input of the reference is of its cells.
        const cells = entry.method.inputs.find(input => input.role === fill.role)?.source === 'reference' ? entry.shape.reference.cells : entry.shape.cells;
        inputs[fill.input] = readsObsmRows(entry.method, fill)
          ? (target, stop) => fillRowsBackwards(target, array, cells, stop)
          : (target, stop) => fillHandoff(target, array, stop);
        if (fill.part === 'positions') filled[fill.role] = { ...filled[fill.role], positions: array };
        const answer = entry.answers[fill.role]?.[fill.part];
        if (answer !== undefined) filled[fill.role] = { ...filled[fill.role], [fill.part]: answer };
      }
      for (const empty of steps.empties.filter(each => each.step === at)) inputs[empty.input] = emptyFill;
      for (const each of [...steps.given, ...fromPage].filter(one => one.step === at)) inputs[each.input] = (target, stop) => fillHandoff(target, each.values, stop);
      const ran = await chain.run(at - offset, { inputs, signal: null });
      outputs.set(at, ran.outputs);
      summaries.push(ran.summary);
      made = ran.made;
      // As the page's run asks it after each step.
      const ended = entry.method.kernel.ended?.({ resolved: entry.resolved, summaries, filled }) ?? null;
      if (ended !== null) return { ended, workers: made.workers, transport: made.transport };
    }
    // The outputs a method gives, as the engine hands them over (read by the store once the elements are made), and
    // what it reads of them into this thread, before the chain closes.
    const arrays = arraysOf(steps, at => outputs.get(at));
    const read = await arraysRead(steps, at => outputs.get(at));
    const context = { resolved: entry.resolved, shape: entry.shape, keys: entry.keys, inputs: entry.inputs, arrays, summaries, read, filled };
    const { workers, transport } = made;
    // A ladder: each rung made of its share of what the chain made, as the page's run makes it, from the arrays read.
    if (entry.rungs !== undefined) {
      const rungs = [];
      for (const [at, rung] of entry.rungs.entries()) {
        rungs.push(await madeOfHanded(entry.method, { ...context, resolved: rung.resolved, keys: rung.keys, ...entry.method.kernel.sweepSplit(context, at, entry.rungs.length) }));
      }
      return { rungs, ended: null, workers, transport };
    }
    return { ...(await madeOfHanded(entry.method, context)), workers, transport };
  } finally {
    await chain.close();
  }
}

/** Every typed array of `value` by its path, and what else it holds as JSON. */
function partsOf(value, path, arrays, plain) {
  if (ArrayBuffer.isView(value)) {
    arrays.push([path, value]);
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) partsOf(inner, path === '' ? key : `${path}.${key}`, arrays, plain);
    return;
  }
  plain[path] = value;
}

/** Every typed array of what a run made, by its element's slot and key and its path in the element. */
export function elementArrays(made) {
  return (made.elements ?? []).flatMap(element => {
    const arrays = [];
    partsOf(element, '', arrays, {});
    return arrays.map(([path, array]) => [`${element.slot}/${element.key} ${path}`, array]);
  });
}

/**
 * What a run made, said so that two runs are compared by it: each element
 * by its slot and key, every typed array in it as its type, length and
 * SHA-256, the rest of it as it is; the summary as it is; or what ended
 * the run.
 *
 * @param {{elements?: Object[], summary?: Object, ended?: Object|null}} made
 * @returns {Promise<{summary: Object, digests: Record<string, string>}>}
 */
export async function recordOf(made) {
  if (made.ended !== null && made.ended !== undefined) return { summary: { ended: made.ended }, digests: {} };
  const digests = {};
  for (const element of made.elements) {
    const arrays = [];
    const plain = {};
    partsOf(element, '', arrays, plain);
    const name = `${element.slot}/${element.key}`;
    for (const [path, array] of arrays) {
      digests[`${name} ${path}`] = `${array.constructor.name}[${array.length}] ${await sha256Hex(new Uint8Array(array.buffer, array.byteOffset, array.byteLength))}`;
    }
    digests[name] = JSON.stringify(plain);
  }
  return { summary: made.summary, digests };
}
