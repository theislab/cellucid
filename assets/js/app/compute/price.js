/**
 * @fileoverview What a run costs before it starts: one price, read by the
 * form's status line, `compute.price`, the estimate an agent's heavy-work
 * card is judged by, the queue's progress and the job's plan line.
 *
 * A price is made of the run's own plan (`resolve.js` `runPlans`: the
 * method with what it needs first, each resolved against the state shown):
 * the engine prices each chain of their programs the run opens, planned on
 * its own as the run plans it (`runChainsOf`, `worker-pool/kernel-run.js`
 * `priceChain`: time from what each phase costs on this machine, the bytes
 * held at the peak, the workers and the transport), and what a method's
 * reads, storing and landing take is added from what earlier runs on this
 * page took (each size priced from the measurements nearest it:
 * `sizedMs`), with what its action spends of its own (its stages, the same
 * for each run of its kind whatever its size: `actionMs`). A start of the
 * pool's workers under way is counted for what is left of it when the run
 * opens its chain, after its action's first stages: the two go on
 * together; each chain the run opens after an earlier one closed (a later
 * chain, a method's second part) waits for its gang to start again
 * (`reopenMs`). A method whose result is here already costs nothing.
 *
 * **Never a refusal.** A run that may not finish here (its memory is more
 * than the page may use) is priced all the same, with why (`limit`) and
 * the number of cells it would fit at (`smaller`); Run stays the person's.
 * A price is refused only for what Run itself would refuse (an array that
 * is not there, a name the file stores).
 *
 * **A share never costs more than a larger share:** every part of a price
 * is a count of the cells (or of the graph's entries) times a rate, with
 * the engine's own rule holding where the search changes kind; the
 * engine's time of a phase follows its stated time between the runs this
 * page measured, each no less than a run stated cheaper (`kernel-run.js`
 * `shapedMs`). What the engine trades memory for time with (more workers,
 * a stream held) is chosen once for every share: a share's chain is
 * planned with the choices of the same chain on every cell of the dataset
 * (`wholeChainOf`, `kernel-run.js` `planFor`), so its time, memory and
 * download are those choices' counts of fewer cells. Its memory has two
 * exceptions. Where every cell fits the room on no number of workers, a
 * share is planned on the most workers and streams its own memory allows
 * (`planFor`), so a smaller share may hold more than a larger one on a
 * dataset too large to run whole here. And the reader's: a share of fewer
 * than every cell is read through a gather of its rows and the lookups of
 * them, which every cell is not (`fillsHeldOf`).
 *
 * **The memory at its peak** is the engine's (the arena of the chain the
 * run holds then) and what the reader holds beside it at once: the fills
 * of one step run together (`kernel-run.js` `Chain.run` asks for every
 * input of a step at once), so the step of that chain whose fills hold the
 * most is added, each fill by the one rule of what a fill holds
 * (`data/anndata/reader/fill-held.js`), which the reader counts its fills
 * by.
 *
 * **A run that reads the expression matrix** reads it as a stream, in
 * traversals (`passOf`): each takes the longer of its kernels and what the
 * reader takes for it, which is the read plan's one cost model
 * (`data/anndata/subsample-plan.js` `passReadMs`: the transfer over the
 * link the reader prices the source's reads at, decoding at the rate its
 * decoders decode, the reader's own work an entry,
 * `passEntryNs`, and a decoded byte it takes in, `STATED_PASS_INTAKE_NS`,
 * and what the first writes through to the kept parts of a
 * versioned remote file), from the reader's facts of the matrix (`plan.facts`:
 * what one traversal fetches, decodes and reads of this machine's disk,
 * and whether a later one fetches again). Its blocks are cut from those
 * facts for a price and from the matrix's majors for a run. The price says
 * how many traversals the run makes, what it downloads, what this
 * browser's kept parts hold of it already and what the run adds to them,
 * and what the reader holds beside the run's arrays.
 *
 * **Read once or on every traversal.** A program that traverses the matrix
 * more than once reads it once where the memory room holds its first
 * traversal for the run (the engine's plan, `kernel-run.js`): a later
 * traversal then reads nothing, and the price says which way the run goes
 * (`matrixReads` against `passes`) and what holding it takes
 * (`residentBytes`, part of `peakBytes`), in its words too.
 *
 * @module app/compute/price
 */

import { STATED_WORKER_START_MS, chainTransport, medianOf, passEntryNs, passIntakeNs, priceChain } from '../worker-pool/kernel-run.js';
import { poolWorkerCount } from '../worker-pool/worker-pool.js';
import { formatBytes, formatCountOf, formatDuration } from '../../utils/format-units.js';
import { upperFirst } from '../../utils/text-case.js';
import { matrixValue } from '../../data/anndata/element-slots.js';
import { passReadMs } from '../../data/anndata/subsample-plan.js';
import { decodeWorkerCount } from '../../formats/io/decode-pool.js';
import { fillHeldBytes, fillPartsMost, passHeldBytes, passRowsMostBytes, scopeRowsMostBytes } from '../../data/anndata/reader/fill-held.js';
import { expressionMatrixName } from '../../data/data-mapping.js';
import { READ_AHEAD } from '../../numerics/engine/handoff.js';
import { BY_CELLS, BY_GENES, passPlan } from '../../numerics/pass/cuts.js';
import { grainsOf } from '../../numerics/pass/grain.js';
import { stepsPlanned } from '../../numerics/engine/chain.js';
import { kernelChain, partSteps, passKey, runChain } from './chain.js';
import { INPUT_KINDS, stepTitle } from './methods/define-method.js';
import { METHODS, methodOf } from './methods/index.js';
import { shownElements } from './landing.js';
import { outputPart } from './structures.js';

/** The share of what the page may still use from which a price says its memory. */
const MEMORY_SAID_FROM = 0.1;

/**
 * What the reader takes to hand a step the inputs of one kind it reads
 * (`fillKindOf`), asked at once, before this page measured fills of that
 * kind: a time for the reads together and a time an element (developer doc
 * 40 has the measurements). An element of the file is decoded as
 * it is read: `read` (a latent space, a labeling's codes, a gene family's
 * names, an obs column), `graph` (a graph's parts, checked to be symmetric
 * as they are read). One of a kept result is read from the computed store
 * as it was written, a few times faster: `computed`, `graph:computed`.
 * `result`: a kept result's columns read as the columns of a result (QC
 * flags reading QC metrics'); `expression:order`: a pass's order, which the
 * reader makes from the scope's rows. Once the page has handed over fills
 * of a kind, what it measured takes their place (`noteFill`).
 */
export const STATED_FILLS = Object.freeze({
  read: Object.freeze({ readMs: 6, elementNs: 22 }),
  computed: Object.freeze({ readMs: 4, elementNs: 6 }),
  graph: Object.freeze({ readMs: 6, elementNs: 60 }),
  'graph:computed': Object.freeze({ readMs: 10, elementNs: 36 }),
  result: Object.freeze({ readMs: 6.5, elementNs: 20 }),
  'expression:order': Object.freeze({ readMs: 10, elementNs: 20 }),
});

/** What a fill kind (`fillKindOf`) adds for an input read from a kept result. */
const FROM_RESULT = ':computed';

/** What a fill of the kind `kind` costs before one was measured: its own (`STATED_FILLS`), else a read of the file or of a kept result. */
const statedFill = kind => STATED_FILLS[kind] ?? (kind.endsWith(FROM_RESULT) ? STATED_FILLS.computed : STATED_FILLS.read);

/**
 * What the thread that fills a pass's stream spends on an entry before this
 * page measured one (`passEntryNs`), by how the pass reads: by cells it
 * filters, puts in canonical form and copies each entry; by genes the
 * decode workers cut each gene's run of the pass rows, and it copies what
 * they give. Stated from Suo's first traversal by genes (developer doc 40
 * has the measurement).
 */
export const STATED_PASS_ENTRY_NS = Object.freeze({ cells: 14, genes: 0.5 });

/**
 * What the thread that fills a pass's stream spends on a decoded byte it
 * takes in before this page measured one (`passIntakeNs`), whichever way
 * the pass reads: handing each chunk to a decoder and taking its answer,
 * placing it in its range, converting it (64-bit integers widened), posting
 * the block. The same quantity the passes measure (each place that thread
 * spends it counts it to the pass's activity, `ReadActivity.spent`), stated
 * as the median of Suo's passes by genes on both transports and the PBMC's
 * by cells (developer doc 40 has the measurements).
 */
export const STATED_PASS_INTAKE_NS = 0.7;

/**
 * What storing a result takes before this page stored one: a time an
 * element (each is put on its own, a round trip to the reader and a write
 * of its own; the record written after them is part of the last) and a
 * time a byte of its elements, measured (developer doc 40).
 */
export const STATED_STORE = Object.freeze({ elementMs: 1.5, bytesPerMs: 6.75e5 });

/**
 * What landing a result takes before this page landed one, in
 * milliseconds: a time a landing and a time an element it mounts (each a
 * field of the dataset, with what the page draws of it); and, for a result
 * asked to be shown, a time an element it shows (`landing.js`
 * `shownElements`: the embedding the view takes, the column it is colored
 * by, each loaded and drawn), measured (developer doc 40).
 */
export const STATED_LANDING = Object.freeze({ landingMs: 8, elementMs: 0.8, shownElementMs: 12.6 });

/**
 * What a method's action spends of its own before this page measured one
 * of its kind (`actionKindOf`), in milliseconds (`run.js` `ActionTime`):
 * everything of its run besides its programs, the reader's fills, storing,
 * landing and the wait for the pool's workers to start, until its result
 * has landed -- its stages: its plans resolved, its result claimed, the
 * reader's plan of its pass and the positions of the genes it reads, its
 * answer read, the history's reading of its inputs -- the same for each run
 * of a method whatever its size; and of that, what comes before it opens
 * its chain (`beforeChainMs`). Developer doc 40 has the measurement.
 */
export const STATED_ACTION = Object.freeze({ ms: 25, beforeChainMs: 12 });

/**
 * What making a kernel's sizes from the values it reads takes besides a
 * time a cell (`kernel.sizedBy.measured`'s `cellNs`), before this page
 * measured one of its series: the plan's yields to the page between its
 * steps.
 */
export const STATED_SIZING_MS = 1;

/** How many of the latest measurements of one thing (fills of a kind, stores, landings) its price is fitted to. */
const SAMPLES_FITTED = 16;
/** The fills this page measured most recently, by what they read (`fillKindOf`), each `[elements, ms]`. @type {Map<string, Array<[number, number]>>} */
const filled = new Map();
/** The results this page stored most recently, each `[elements, bytes, ms]`. @type {Array<[number, number, number]>} */
const stores = [];
/** The landings this page measured of results not shown, most recently, by kind (`landingKindOf`), each `[elements, ms]`. @type {Map<string, Array<[number, number]>>} */
const landed = new Map();
/**
 * The landings this page measured of results shown, most recently, by kind, each `[elements, shown, ms]` (`shown`: the
 * elements it showed). @type {Map<string, Array<[number, number, number]>>}
 */
const landedShown = new Map();
/**
 * What the actions this page measured most recently spent of their own, by kind of run (`actionKindOf`), each
 * `[ms, beforeChainMs|null]`. @type {Map<string, Array<[number, number|null]>>}
 */
const actions = new Map();
/** What the chains this page opened after a run's earlier chain closed most recently waited, each in ms. @type {number[]} */
const reopens = [];
/** The sizings this page measured most recently, by method and series (`sizingSeries`), each `[cells, ms]`. @type {Map<string, Array<[number, number]>>} */
const sizings = new Map();

/** One measurement `[size, ms]` kept among the latest of its thing. */
function keepSample(samples, size, ms) {
  if (!(size >= 0) || !(ms >= 0)) return;
  samples.push([size, ms]);
  if (samples.length > SAMPLES_FITTED) samples.shift();
}

/**
 * What a fill reads, as its price is measured apart: the kind of its input;
 * its part where one input reads different things (a matrix's pass order,
 * which the reader makes from the scope's rows, and its totals, which it
 * reads from an obs column); and, for any other kind, whether the input is
 * a kept result's (read from the computed store) or the file's (decoded).
 * A result's columns are always a kept result's.
 *
 * @param {string} kind - The input's kind (`INPUT_KINDS`)
 * @param {string} part - The fill's part
 * @param {{file: string}|{result: string}} from - Where the input is from (`resolve.js` `MethodPlan`'s `inputs`)
 * @returns {string}
 */
export function fillKindOf(kind, part, from) {
  if (kind === 'expression') return `${kind}:${part}`;
  return kind === 'result' || !('result' in from) ? kind : `${kind}${FROM_RESULT}`;
}

/** The reader handed a step its inputs of the kind `kind` (`fillKindOf`), `elements` together, in `ms`. */
export function noteFill(kind, elements, ms) {
  let samples = filled.get(kind);
  if (samples === undefined) filled.set(kind, samples = []);
  keepSample(samples, elements, ms);
}

/** A result of `elements` elements holding `bytes` was stored in `ms`: its elements put and its record written. */
export function noteStored(elements, bytes, ms) {
  if (!(elements >= 0) || !(bytes >= 0) || !(ms >= 0)) return;
  stores.push([elements, bytes, ms]);
  if (stores.length > SAMPLES_FITTED) stores.shift();
}

/**
 * What a landing does, by what its elements are (`structures.js`): each
 * structure it lands, and whether a labeling carries the categories of a
 * field it read (`carries`: its colors carried over, which reads its values
 * into the page). Landings of one kind do the same for each element; a
 * labeling whose colors are carried and a column of flags do not.
 *
 * @param {{outputs: ReadonlyArray<{role: string, carries?: string|null}>}} method
 * @param {ReadonlyArray<{role: string, structure: string}>} elements - Its outputs or elements, of one result or of
 *   several alike (a ladder's rungs)
 * @returns {string}
 */
export function landingKindOf(method, elements) {
  const carries = role => method.outputs.some(output => (output.role === role || role.startsWith(`${output.role}.`)) && typeof output.carries === 'string');
  return [...new Set(elements.map(({ role, structure }) => `${structure}${carries(role) ? ' carried' : ''}`))].sort().join(' ');
}

/**
 * A result of `elements` elements, of kind `kind` (`landingKindOf`), landed
 * in `ms` (its mount and what the page did with it), `shown` of them shown
 * (`shownElements`; 0 for a result not asked to be shown).
 */
export function noteLanded(kind, elements, ms, shown = 0) {
  if (shown > 0) {
    if (!(elements >= 0) || !(ms >= 0)) return;
    let samples = landedShown.get(kind);
    if (samples === undefined) landedShown.set(kind, samples = []);
    samples.push([elements, shown, ms]);
    if (samples.length > SAMPLES_FITTED) samples.shift();
  } else {
    let samples = landed.get(kind);
    if (samples === undefined) landed.set(kind, samples = []);
    keepSample(samples, elements, ms);
  }
}

/**
 * What kind of run an action's own stages are of (`actionMs`): its
 * method's, whose stages are the same at any size (the inputs it resolves,
 * the pass it plans or none, the result it claims), and of a ladder, its
 * rungs, each claimed. A run of another method does other stages: its
 * time says nothing of this one's.
 *
 * @param {{method: {id: string}, rungs?: ReadonlyArray<unknown>}} plan - The run's plan of the method asked for
 *   (`resolve.js` `MethodPlan`)
 * @returns {string}
 */
export function actionKindOf(plan) {
  return plan.rungs === undefined ? plan.method.id : `${plan.method.id}\u0000${plan.rungs.length}`;
}

/**
 * An action of kind `kind` (`actionKindOf`) spent `ms` of its own
 * (`STATED_ACTION`), `beforeChainMs` of it before it opened its chain
 * (null: it ran on a chain an earlier action of its run opened).
 */
export function noteAction(kind, ms, beforeChainMs = null) {
  if (!(ms >= 0) || !Number.isFinite(ms)) return;
  let samples = actions.get(kind);
  if (samples === undefined) actions.set(kind, samples = []);
  // Part of it, as both are measured on one clock (a difference of the same instants may round apart).
  samples.push([ms, beforeChainMs === null || !Number.isFinite(beforeChainMs) ? null : Math.min(ms, Math.max(0, beforeChainMs))]);
  if (samples.length > SAMPLES_FITTED) samples.shift();
}

/** The series a plan's sizing is measured in (`kernel.sizedBy.measured`): its method's, of sizings alike. */
const sizingSeries = plan => `${plan.method.id}\u0000${plan.method.kernel.sizedBy.measured(plan.shape).series}`;

/**
 * A plan's kernel was sized (`resolve.js` `MethodPlan`'s `sizingMs`: its
 * values read into the page and its sizes made there, whatever planned it):
 * what its price counts of a sizing of its series, apart from its action's
 * own stages, less its wait for fields the page did not hold yet to load
 * (`sizingLoadMs`): the page keeps a field it loaded, so the sizing of a run
 * priced now, a price having sized its plan as the run does, never waits
 * so. Nothing for a plan whose planning made no sizes.
 *
 * @param {import('./resolve.js').MethodPlan} plan
 */
export function noteSized(plan) {
  if (plan.sizingMs === null || plan.sizingMs === undefined || plan.method.kernel.sizedBy === undefined) return;
  const series = sizingSeries(plan);
  let samples = sizings.get(series);
  if (samples === undefined) sizings.set(series, samples = []);
  keepSample(samples, plan.shape.cells, plan.sizingMs - (plan.sizingLoadMs ?? 0));
}

/**
 * What a run of `plan` takes to size its kernel (`kernel.sizedBy`) before
 * its chain opens: by the sizings of its series this page measured
 * (`sizedMs` over the cells), its kernel's stated time a cell before any; 0
 * for a kernel not sized by what it reads. A run sizes it once, whether its
 * plan was sized for a price or not.
 *
 * @param {import('./resolve.js').MethodPlan} plan
 */
export function sizingMs(plan) {
  const sizedBy = plan.method.kernel.sizedBy;
  if (sizedBy === undefined) return 0;
  return sizedMs(sizings.get(sizingSeries(plan)) ?? [], plan.shape.cells, STATED_SIZING_MS, sizedBy.measured(plan.shape).cellNs / 1e6);
}

/**
 * A chain opened after the run's earlier chain closed (a later chain of the
 * run, a method's second part: `run.js`) waited `ms` before its first step:
 * what its gang's workers, ended at that close, took to start again, and
 * what the run did between (the outputs the next chain is handed, read into
 * the page).
 */
export function noteReopen(ms) {
  if (!(ms >= 0) || !Number.isFinite(ms)) return;
  reopens.push(ms);
  if (reopens.length > SAMPLES_FITTED) reopens.shift();
}

/**
 * What a chain opened after the run's earlier one closed waits: the median
 * of what this page's latest such openings took (`noteReopen`), before any a
 * start of every worker of the pool as the engine states one
 * (`kernel-run.js` `STATED_WORKER_START_MS`).
 */
export function reopenMs() {
  return reopens.length === 0 ? STATED_WORKER_START_MS * poolWorkerCount() : medianOf(reopens);
}

/**
 * What an action of kind `kind` (`actionKindOf`) spends of its own, and of
 * that before it opens its chain: the median of what this page's latest
 * actions of its kind measured (an action that waited for another on its
 * state, or for a gesture to settle, says little of the next), as stated
 * before any.
 *
 * @param {string} kind
 * @returns {{ms: number, beforeChainMs: number}}
 */
export function actionMs(kind) {
  const samples = actions.get(kind) ?? [];
  const before = samples.map(([, ms]) => ms).filter(ms => ms !== null);
  return {
    ms: samples.length === 0 ? STATED_ACTION.ms : medianOf(samples.map(([ms]) => ms)),
    beforeChainMs: before.length === 0 ? STATED_ACTION.beforeChainMs : medianOf(before),
  };
}

/**
 * The time of something of `size` that takes a fixed time and a time a
 * unit of its size, from what this page measured of it (`samples`, each
 * `[size, ms]`): each size measured by the median of its measurements, a
 * larger size never less than a smaller one; a size between two measured
 * by the line between them; one below the least measured, or above the
 * most, by the nearest measured, scaled by the stated parts (`fixedMs`,
 * `perUnitMs`), so a measurement says how fast this page is at both; before
 * any, as stated. A size is priced from the measurements nearest it: a
 * small run's fixed part is what small runs took, never what a line through
 * larger ones leaves at its start.
 */
function sizedMs(samples, size, fixedMs, perUnitMs) {
  const stated = count => fixedMs + count * perUnitMs;
  if (samples.length === 0) return stated(size);
  /** @type {Map<number, number[]>} */
  const bySize = new Map();
  for (const [count, ms] of samples) {
    if (!bySize.has(count)) bySize.set(count, []);
    bySize.get(count).push(ms);
  }
  const sizes = [...bySize.keys()].sort((left, right) => left - right);
  const times = [];
  for (const count of sizes) times.push(Math.max(times.at(-1) ?? 0, medianOf(bySize.get(count))));
  const scaled = at => (stated(at) > 0 ? (times[sizes.indexOf(at)] * stated(size)) / stated(at) : times[sizes.indexOf(at)]);
  if (size <= sizes[0]) return scaled(sizes[0]);
  if (size >= sizes[sizes.length - 1]) return scaled(sizes[sizes.length - 1]);
  const above = sizes.findIndex(count => count >= size);
  const [low, high] = [sizes[above - 1], sizes[above]];
  return times[above - 1] + ((times[above] - times[above - 1]) * (size - low)) / (high - low);
}

/**
 * What the reader takes to hand over inputs of `elements` of the kind
 * `kind` together (`sizedMs` over the fills of that kind this page
 * measured, as stated before any).
 */
function fillMs(kind, elements) {
  const stated = statedFill(kind);
  return sizedMs(filled.get(kind) ?? [], elements, stated.readMs, stated.elementNs / 1e6);
}

/**
 * What storing a result of `elements` elements holding `bytes` takes: a
 * time an element and a time a byte, fitted to the stores this page
 * measured (least squares through no fixed part, neither below 0); from
 * stores all of one shape (one store, or each the same elements to the
 * byte), the stated parts scaled to the latest; before any, as stated.
 */
function storeMs(elements, bytes) {
  const stated = (count, size) => count * STATED_STORE.elementMs + size / STATED_STORE.bytesPerMs;
  let xx = 0;
  let xy = 0;
  let yy = 0;
  let xm = 0;
  let ym = 0;
  for (const [count, size, ms] of stores) {
    xx += count * count;
    xy += count * size;
    yy += size * size;
    xm += count * ms;
    ym += size * ms;
  }
  const determinant = xx * yy - xy * xy;
  // One shape measured (every store a multiple of one): it says how fast this page is at both parts, not which.
  if (stores.length === 0 || !(determinant > 1e-9 * xx * yy)) {
    if (stores.length === 0) return stated(elements, bytes);
    const [count, size, ms] = stores[stores.length - 1];
    const statedLatest = stated(count, size);
    return statedLatest > 0 ? (ms * stated(elements, bytes)) / statedLatest : ms;
  }
  let perElement = (xm * yy - ym * xy) / determinant;
  let perByte = (ym * xx - xm * xy) / determinant;
  if (perElement < 0) {
    perElement = 0;
    perByte = ym / yy;
  } else if (perByte < 0) {
    perByte = 0;
    perElement = xm / xx;
  }
  return elements * perElement + bytes * perByte;
}

/**
 * What landing a result of kind `kind` (`landingKindOf`) of `elements`
 * elements costs, `shown` of them shown (`shownElements`, for a result
 * asked to be shown; else 0): its mount, by the landings of results of its
 * kind not shown this page measured (`sizedMs`, as stated before any), and
 * a time an element shown, what this page's shown landings of its kind took
 * beyond their mount, an element shown (as stated before any). A landing of
 * another kind says nothing of it: a labeling whose colors are carried
 * reads its values to color them, a column of flags lands as it is. Also
 * what applying a recorded Compute step again in its place costs, its
 * result found under its recipe or mounted to be made on first need, never
 * computed there.
 *
 * @param {string} kind
 * @param {number} elements
 * @param {number} [shown]
 * @returns {number} Milliseconds
 */
export function landingMs(kind, elements, shown = 0) {
  const mounted = count => sizedMs(landed.get(kind) ?? [], count, STATED_LANDING.landingMs, STATED_LANDING.elementMs);
  if (shown === 0) return mounted(elements);
  const samples = landedShown.get(kind) ?? [];
  let shownMs = STATED_LANDING.shownElementMs;
  if (samples.length > 0) {
    shownMs = samples.reduce((sum, [count, each, ms]) => sum + Math.max(0, ms - mounted(count)) / each, 0) / samples.length;
  }
  return mounted(elements) + shown * shownMs;
}

/** Forget what this page measured (tests). */
export function forgetMeasured() {
  filled.clear();
  stores.length = 0;
  landed.clear();
  landedShown.clear();
  actions.clear();
  reopens.length = 0;
  sizings.clear();
}

/**
 * The role of the `expression` input of a plan's method whose matrix the
 * run reads in a pass (the dataset open's, else the reference's: a method
 * that reads both reads each in passes of its own, `passGenesOf`); null for
 * a method that reads no matrix.
 *
 * @param {{method: {inputs: ReadonlyArray<{role: string, kind: string, source?: string}>}, facts?: Object|null, sources?: Object}} plan
 * @returns {string|null}
 */
export function matrixRoleOf(plan) {
  const matrices = plan.method.inputs.filter(input => input.kind === 'expression');
  return matrices.find(input => matrixFactsOf(plan, input.role).facts !== null)?.role ?? null;
}

/**
 * The reader's facts of the matrix the input `role` reads and of a pass
 * over its gene selection (`MethodPlan.facts`, `selection`): the plan's
 * own, or for an input of the reference the reference's
 * (`MethodPlan.sources`).
 *
 * @param {Object} plan
 * @param {string} role
 * @returns {{facts: Object|null, selection: Object|null}}
 */
function matrixFactsOf(plan, role) {
  const of = plan.method.inputs.find(input => input.role === role)?.source ?? 'open';
  const held = of === 'reference' ? plan.sources?.reference ?? null : plan;
  return { facts: held?.facts ?? null, selection: held?.selection ?? null };
}

/** The cells an input of a plan is read on: the reference's for an input of it (`MethodPlan.sources`). */
function cellsOfInput(plan, role) {
  return plan.inputs[role]?.source === 'reference' ? plan.sources.reference.scope : { ...plan.scope, n: plan.shape.cells };
}

/**
 * The entries of each major of a pass, said by the reader's facts alone
 * (a price is made before its majors are read): the pass's entries spread
 * evenly, the first major holding at least the largest one the facts name,
 * so its slots are never priced smaller than the run's.
 */
function estimatedMajors(facts, orientation) {
  const majors = orientation === BY_CELLS ? grainsOf(facts.rows) : facts.selected;
  const out = new Float64Array(majors);
  if (majors === 0) return out;
  out.fill(facts.entries / majors);
  out[0] = Math.max(out[0], facts.largestMajor ?? 0);
  return out;
}

/**
 * What one traversal of a pass over `facts.rows` reads: the reader's cost
 * where its facts are of those rows; for a share priced from the facts of
 * more of them (every cell's, `resolve.js`, or the scope's for a smaller
 * share), the cost the reader gave at the least of its shares that holds
 * them (`costAt`), so a smaller share never reads more.
 */
function costOf(facts) {
  const { cost, costAt } = facts;
  const all = costAt[costAt.length - 1];
  if (facts.rows >= all.cells) return cost;
  const at = costAt.find(each => each.cells >= facts.rows);
  const ratio = (now, whole) => (whole > 0 ? now / whole : 0);
  const fetched = ratio(at.fetchBytes, cost.fetchBytes);
  const stored = ratio(at.storedBytes, cost.storedBytes);
  return {
    ...cost,
    storedBytes: at.storedBytes,
    fetchBytes: at.fetchBytes,
    decodedBytes: at.decodedBytes,
    requests: Math.ceil(cost.requests * fetched),
    keptBytes: Math.ceil(cost.keptBytes * stored),
    keepsBytes: Math.ceil(cost.keepsBytes * fetched),
  };
}

/**
 * What traversal `t` of a pass reads (`passReadMs`'s cost): the first
 * fetches what this browser does not hold (and a MatrixMarket folder holds
 * its rows first) and, where the source keeps what it reads, writes it
 * through to the kept parts; a later one fetches again only where the
 * source keeps nothing of what it read. Made again (`remake`), nothing
 * kept parts hold now is there any more: the first traversal fetches it
 * too, and keeps it again.
 */
function traversalCost(facts, t, remake) {
  const cost = costOf(facts);
  const fetched = cost.fetchBytes + (remake ? cost.keptBytes : 0);
  const bytes = t === 0 ? fetched + (facts.held?.ensureBytes ?? 0) : cost.repeats === 'fetch' ? fetched : 0;
  const keepsBytes = t > 0 ? 0 : remake && cost.keepsBytesPerMs !== null ? fetched : cost.keepsBytes;
  return {
    bytes, requests: bytes > 0 ? cost.requests : 0, decodedBytes: cost.decodedBytes + (t === 0 ? facts.held?.ensureBytes ?? 0 : 0), entries: facts.entries, steps: null,
    keepsBytes, keepsBytesPerMs: cost.keepsBytesPerMs,
    // What the reader's last traversal of the matrix took an entry, one that fetched or not as this one does.
    readNs: (bytes > 0 ? cost.readNs?.fetching : cost.readNs?.local) ?? null,
  };
}

/**
 * The decode workers that decode a pass's chunks: every one the reader
 * runs, as many as the cores give (`formats/io/decode-pool.js`).
 */
const passDecodeWorkers = () => decodeWorkerCount(Infinity);

/**
 * What the reader takes for traversal `t` of a pass, as its facts price it
 * (`reader/matrix-pass.js` `matrixPassFacts`): its fetches over the link
 * the reader prices any read of the source at (`facts.link`; none for a
 * source of this machine or one this browser keeps), at the link's
 * concurrency for work in the background (a pass reads behind the page's
 * own reads), its chunks at the rate its decoders decode, all of them
 * together (`cost.decodeBytesPerMs`), its entries and the decoded bytes it
 * takes in at what the reader spent on each in earlier passes (stated
 * before one).
 */
function traversalMs(facts, t, remake) {
  const orientation = facts.orientation === 'genes' ? 'genes' : 'cells';
  const entryNs = passEntryNs(orientation) ?? STATED_PASS_ENTRY_NS[orientation];
  return passReadMs(traversalCost(facts, t, remake), facts.link ?? null, facts.cost.decodeBytesPerMs ?? null, entryNs, passIntakeNs() ?? STATED_PASS_INTAKE_NS);
}

/**
 * The passes a plan's streams read (`chain.js` `passKey`), each with the
 * `genes` input whose genes it holds (null: every gene), as its kernel's
 * chain declares them.
 *
 * @param {import('./resolve.js').MethodPlan} plan
 * @returns {Map<string, {genes: string|null, matrix: string}>}
 */
export function passGenesOf(plan) {
  const out = new Map();
  for (const step of kernelChain(sweptPlan(plan)).steps) {
    for (const { matrix, genes = null } of Object.values(step.streams ?? {})) out.set(passKey(matrix, genes), { genes, matrix });
  }
  return out;
}

/**
 * The reader's facts of a plan's pass over the matrix its input `matrix`
 * reads (of its own dataset: `matrixFactsOf`), at the genes of its input
 * `genes` (null: every gene).
 */
export function factsOfPass(plan, genes, matrix) {
  const { facts, selection } = matrixFactsOf(plan, matrix);
  // A gene selection that reads no column reads every gene: its pass is the matrix's own. A gene list names its genes
  // by the axis's names, whatever its key: its pass is over them.
  const everyGene = plan.method.inputs.find(input => input.role === genes)?.kind === 'genes' && plan.inputs[genes]?.key === null;
  if (genes === null || (selection?.role === genes && everyGene)) return facts;
  if (selection?.role !== genes) throw new TypeError(`Method '${plan.method.id}': a stream reads the genes of its input '${genes}', which its plan has no pass of.`);
  return selection.facts;
}

/**
 * How a plan reads its matrix as streams (`chain.js` `Pass`), by pass
 * (`passKey`): none for a method that reads no matrix. Each is cut from
 * the matrix's majors at its genes when the run read them (`plan.majors`,
 * with the var positions read, `plan.selected`), else from the reader's
 * facts of the pass (`plan.facts`, `plan.selection`). `unknownGenesAs`: the
 * genes that hold an entry a pass by cells is cut with where the reader
 * knows none (absent: every selected gene; `priceOfPlans` asks with none).
 *
 * @param {import('./resolve.js').MethodPlan & {majors?: Record<string, Object>|null, selected?: Record<string, Int32Array|null>, remake?: boolean,
 *   unknownGenesAs?: number}} plan
 * @returns {Record<string, import('./chain.js').Pass>}
 */
export function passesOf(plan) {
  if (matrixRoleOf(plan) === null) return {};
  /** @type {Record<string, import('./chain.js').Pass>} */
  const out = {};
  for (const [key, { genes, matrix }] of passGenesOf(plan)) {
    const facts = factsOfPass(plan, genes, matrix);
    const majors = plan.majors?.[key] ?? null;
    const orientation = (majors ?? facts).orientation === 'genes' ? BY_GENES : BY_CELLS;
    const rows = majors?.rows ?? facts.rows;
    // Where the reader knows none (null) the cut counts them by genes from the majors, and takes every selected gene by
    // cells, a bound (`unknownGenesWithEntries`).
    const known = (majors === null ? facts : majors).genesWithEntries ?? null;
    const genesWithEntries = known ?? (orientation === BY_CELLS ? plan.unknownGenesAs : undefined);
    const cut = passPlan({ orientation, rows, genes: majors?.genes ?? facts.selected, majorEntries: majors?.majorEntries ?? estimatedMajors(facts, orientation), genesWithEntries });
    out[key] = Object.freeze({
      cut, rows, permuted: (majors ?? facts).permuted === true, storeKey: majors?.storeKey ?? facts.storeKey ?? 'stored', facts,
      genes: genes === null ? null : plan.selected?.[genes] ?? null,
      readMs: t => traversalMs(facts, t, plan.remake === true),
    });
  }
  return out;
}

/**
 * Whether a plan reads a pass by cells whose selected genes that hold an
 * entry its reader does not know (`genesWithEntries` null: a CSR file before
 * a traversal of every gene or its gene index counted them, a dense
 * matrix): its cut takes every selected gene then, a bound of the genes the
 * run finds entries of (`passesOf`).
 */
function unknownGenesWithEntries(plan) {
  if (matrixRoleOf(plan) === null) return false;
  for (const [key, { genes, matrix }] of passGenesOf(plan)) {
    const facts = factsOfPass(plan, genes, matrix);
    const read = plan.majors?.[key] ?? facts;
    if (read.orientation !== 'genes' && (read.genesWithEntries ?? null) === null) return true;
  }
  return false;
}

/**
 * Whether a plan reads a pass whose first traversal fetches requests at a
 * pace the reader has not measured of the host (`facts.link.passRequestMs`
 * null: no pass over it has kept the background concurrency under way, in
 * this visit or an earlier one this browser kept; or the link is not
 * measured at all): its requests are priced at the link's round trips then,
 * which a host answering one request at a time takes longer than
 * (`reader/matrix-pass.js` `passLinkOf`). A traversal priced from what an
 * earlier one took an entry (`readNs`), or one that fetches nothing, is not.
 */
function unknownPassPace(plan) {
  if (matrixRoleOf(plan) === null) return false;
  for (const { genes, matrix } of passGenesOf(plan).values()) {
    const facts = factsOfPass(plan, genes, matrix);
    const first = traversalCost(facts, 0, plan.remake === true);
    if (first.requests > 0 && first.readNs === null && (facts.link?.passRequestMs ?? null) === null) return true;
  }
  return false;
}

/**
 * Where one engine chain of a run's plans stops: before the first plan
 * whose pass reads the genes of a selection an earlier plan of the chain
 * makes (its cut needs that selection's genes, which are known once it is
 * stored), before one that reads an array of rows whose columns an earlier
 * plan of the chain knows once it is made (`resolve.js`: a width null in
 * `shape.result.widths`; Palantir's multiscale space), before one that reads
 * what an earlier plan of the chain makes stored (`feeds[role].stored`: an
 * element read as parts, an array of cells made on other cells), before
 * one sized by what it reads whose sizes are not made yet (its turn plans it
 * again, sized, and opens a chain from it: a run sizes it once), and after
 * one whose chain is in two parts (it opens a chain of its own for its
 * second). The plans from there on wait for a chain of their own (`later`),
 * a feed from a plan before it read from the store instead.
 *
 * @template {import('./resolve.js').MethodPlan} P
 * @param {Array<P>} plans - Of one chain, in order; a feed names an earlier one by its index
 * @returns {{now: Array<P>, later: Array<P>}}
 */
export function chainSplit(plans) {
  const passFed = plan => matrixRoleOf(plan) !== null && [...passGenesOf(plan).values()].some(({ genes }) => genes !== null && plan.feeds[genes] !== undefined);
  const unsized = plan => Object.keys(plan.feeds).length > 0 && Object.values(plan.shape.result?.widths ?? {}).some(width => width === null);
  const parted = plan => kernelChain(sweptPlan(plan)).part !== undefined;
  const storedFed = plan => Object.values(plan.feeds).some(feed => feed.stored === true);
  const notSized = plan => plan.method.kernel.sizedBy !== undefined && plan.shape.sized === null;
  const cut = plans.findIndex((plan, at) => at > 0 && (passFed(plan) || unsized(plan) || storedFed(plan) || notSized(plan) || parted(plans[at - 1])));
  if (cut < 0) return { now: plans, later: [] };
  return {
    now: plans.slice(0, cut),
    later: plans.slice(cut).map(plan => ({
      ...plan,
      feeds: Object.fromEntries(Object.entries(plan.feeds).filter(([, feed]) => feed.method >= cut).map(([role, feed]) => [role, { ...feed, method: feed.method - cut }])),
    })),
  };
}

/**
 * The feeds the run's chain links (`chain.js`): every one but those read
 * stored once their maker has landed (`resolve.js` `feeds[role].stored`),
 * which the reader fills like any stored array.
 *
 * @param {Record<string, {method: number, output: string, stored?: boolean}>} feeds
 * @returns {Record<string, {method: number, output: string}>}
 */
export function linkedFeeds(feeds) {
  return Object.fromEntries(Object.entries(feeds).filter(([, feed]) => feed.stored !== true));
}

/**
 * What of a plan lays its own chain out (`chain.js` `kernelChain`): its
 * method, recipe and shape, of a ladder the values its chain computes, and
 * of a search what it looks for (`search.js`).
 *
 * @param {import('./resolve.js').MethodPlan & {search?: Object}} plan
 */
function sweptPlan(plan) {
  return { method: plan.method, resolved: plan.resolved, shape: plan.shape, sweep: plan.sweep?.values ?? null, search: plan.search ?? null };
}

/** One plan as `runChain` takes it: its links, and the passes its streams read. */
const runMethodOf = plan => ({ ...sweptPlan(plan), reuse: plan.reuse, feeds: linkedFeeds(plan.feeds), passes: plan.reuse ? {} : passesOf(plan) });

/**
 * By output role and part, the elements each part of an output of plan
 * `at` holds at most, as its programs declare them on the chain of the
 * plans up to it (`runChain`, the engine's `planChain`): what a plan that
 * reads it stored is priced by before it is made. Null for a plan that
 * computes nothing.
 *
 * @param {import('./resolve.js').MethodPlan[]} plans
 * @param {number} at
 * @returns {Record<string, Record<string, number>>|null}
 */
function declaredOutputs(plans, at) {
  if (plans[at].reuse || plans[at].kept === true) return null;
  const chain = runChain(plans.slice(0, at + 1).map(runMethodOf));
  const planned = stepsPlanned(chain.steps, { transport: chainTransport(), workers: 1 });
  return Object.fromEntries(Object.entries(chain.methods[at].gives).map(([role, { step, parts }]) => [
    role, Object.fromEntries(Object.entries(parts).map(([part, output]) => [part, planned[step].specs[output].length])),
  ]));
}

/**
 * `plans` with what each reads stored of an earlier plan's result sized at
 * most, before it is made (`resolve.js`: a graph read stored names no
 * entries, a graph of groups read as parts no size): a graph by the entries
 * its maker's rows declare (`indices`); a graph of groups by its maker's
 * connectivities in rows (`indptr`: a group a row; `indices`, each edge
 * of its upper triangle twice) and its places (`pos`, a group's in each
 * dimension). The run sizes each once its maker has landed
 * (`run.js`).
 *
 * @param {import('./resolve.js').MethodPlan[]} plans
 * @returns {import('./resolve.js').MethodPlan[]}
 */
function boundedPlans(plans) {
  const bounded = [];
  plans.forEach(plan => {
    const stored = Object.entries(plan.feeds).filter(([, feed]) => feed.stored === true);
    if (stored.length === 0) {
      bounded.push(plan);
      return;
    }
    const shape = { ...plan.shape };
    for (const [role, feed] of stored) {
      const declared = declaredOutputs(bounded, feed.method);
      if (declared === null) continue;
      const kind = plan.method.inputs.find(input => input.role === role)?.kind;
      if (kind === 'graph') shape.entriesMost = declared[feed.output].indices;
      const abstractions = shape.result?.abstractions;
      if (kind === 'result' && abstractions !== undefined) {
        shape.result = {
          ...shape.result,
          abstractions: Object.fromEntries(Object.entries(abstractions).map(([of, size]) => {
            if (size !== null) return [of, size];
            const { indptr, indices, pos } = declared[of];
            const groups = indptr - 1;
            // Its rows hold each edge both ways: half of them at most, and no more than the pairs of its groups.
            return [of, { groups, edges: Math.min(Math.floor(indices / 2), (groups * (groups - 1)) / 2), dimensions: groups === 0 ? null : pos / groups }];
          })),
        };
      }
    }
    bounded.push({ ...plan, shape });
  });
  return bounded;
}

/** The engine chain of a run's plans (`chain.js`), what a plan reads stored bounded before it is made (`boundedPlans`). */
export function chainOf(plans) {
  return runChain(boundedPlans(plans).map(runMethodOf));
}

/**
 * What the reader holds while it fills a pass's stream (`reader/matrix-pass.js`
 * `streamMatrix`), by the rule it counts it by (`fill-held.js`
 * `passHeldBytes`): its pass rows of its own at their most (a modality's
 * matrix's, `passRowsMostBytes`), the blocks being made (one a block read
 * at once, `READ_AHEAD`), by genes the pass rows on the reader and each
 * decode worker, what each block's reads hold as the reader's facts say it
 * reads one (`facts.blockRead`), and the blocks posted that have not
 * landed: at most what the gang holds of the stream (`posted`, the
 * engine's `streamBytes`).
 */
function readerBytes(plan, pass, decodeWorkers, posted) {
  const { integers } = pass.cut;
  const byGenes = integers.orientation === BY_GENES;
  return passHeldBytes({
    rows: passRowsMostBytes(pass.rows, { modality: plan.modality !== null }),
    blocks: READ_AHEAD * (4 * (integers.blockMajors + 1) + 8 * integers.slotEntries),
    retained: byGenes ? 4 * pass.rows * (1 + decodeWorkers) : 0,
    read: pass.facts.blockRead, byGenes, slotEntries: integers.slotEntries, posted,
  });
}

/**
 * Whether the fill `fill` of `plan` is a read the reader makes for the run
 * (`run.js`'s fills): not a stream, whose traversals are its step's time;
 * not the var positions the page holds; not an input that names nothing to
 * read (no labeling, every gene, a result's element it does not have).
 */
function readsOf(plan, fill) {
  if (fill.pass !== undefined && fill.part !== 'order') return false;
  const input = plan.inputs[fill.role];
  switch (kindOf(plan, fill)) {
    case 'labeling':
    case 'categories': return input.key !== null;
    case 'genes': return fill.part !== 'positions' && input.key !== null;
    // A gene list's genes are handed over as the plan found them: nothing is read.
    case 'geneList': return false;
    case 'result': return input.keys?.[fill.part] !== undefined || (input.abstraction !== undefined && partOfResult(plan.method, fill.role, fill.part) !== null);
    default: return true;
  }
}

/**
 * The output of the result an input of `method` reads that a step reads as
 * parts (`structures.js` `Structure.parts`: a graph of groups), one of
 * which is `part`, with the slot that part is read from; null where the
 * part is none of a structure read as parts.
 *
 * @param {{id: string, inputs: ReadonlyArray<{role: string, of: string|null}>}} method - The method that reads it
 * @param {string} role - Its input's role
 * @param {string} part
 * @returns {{role: string, slot: string}|null}
 */
export function partOfResult(method, role, part) {
  const of = method.inputs.find(input => input.role === role)?.of;
  return of === null || of === undefined ? null : outputPart(methodOf(of).superset, part);
}

/**
 * The slot of the element a fill of a `result` input hands over: its part
 * is a role of the method whose result is read (`resolve.js`), whose
 * output says where it is, or a part of an element of it read as parts
 * (`partOfResult`).
 *
 * @param {{id: string, inputs: ReadonlyArray<{role: string, of: string|null}>}} method - The method that reads it
 * @param {string} role - Its input's role
 * @param {string} part - The role read of the result
 * @returns {string}
 */
export function resultPartSlot(method, role, part) {
  const of = method.inputs.find(input => input.role === role)?.of;
  const superset = of === null || of === undefined ? [] : methodOf(of).superset;
  const output = superset.find(each => each.role === part);
  if (output !== undefined) return output.slot;
  const read = partOfResult(method, role, part);
  if (read === null) throw new TypeError(`Method '${method.id}': its input '${role}' reads no role '${part}' of a result.`);
  return read.slot;
}

/** The parts of a latent input that are of the decomposition it is of, not its rows (`run.js` fills them). */
const DECOMPOSITION_PARTS = Object.freeze(['loadings']);

/**
 * Whether a fill hands over rows of an `obsm` element, one a cell: an input
 * of a kind read from obsm (`INPUT_KINDS`: a latent space, an embedding),
 * the fates that weigh a pseudotime's lineages, or a result's element held
 * there. The reader hands those over as whole rows, named by
 * the cells they are of where it meets them in another order than the
 * scope's (`compute-reads.js` `fillObsmRows`). The parts of the
 * decomposition a latent space is of (`DECOMPOSITION_PARTS`: its loadings, a
 * row a gene) are none.
 *
 * @param {{id: string, inputs: ReadonlyArray<{role: string, kind: string, of: string|null}>}} method - The method that reads it
 * @param {{role: string, part: string}} fill
 * @returns {boolean}
 */
export function readsObsmRows(method, { role, part }) {
  const kind = method.inputs.find(input => input.role === role)?.kind;
  return (INPUT_KINDS[kind]?.slot === 'obsm' && !DECOMPOSITION_PARTS.includes(part)) || (kind === 'pseudotime' && part === 'weights') || (kind === 'result' && resultPartSlot(method, role, part) === 'obsm');
}

/** The kind of the input a fill of `plan` hands over. */
const kindOf = (plan, fill) => plan.method.inputs.find(each => each.role === fill.role)?.kind;

/**
 * What the reader holds at most while it fills one input of `plan`
 * (`fill-held.js`), handing over `handedBytes` in `length` elements, as
 * the parts of a fill (`fillHeldBytes`' parts): a gene axis's column
 * (flags, the bits of its families) read whole and handed over, one `u8` a
 * gene; a pass's order, made from its pass rows (`matrix-pass.js`
 * `fillPassOrder`); and an element of the cells (a latent space, a
 * labeling's codes, a result's column, the totals a pass normalises by)
 * read in slabs at the scope's rows, at the most a fill of its size can
 * hold (`fillPartsMost`): every cell of the dataset (no gather) or some,
 * on its result's own rows or looked up. `rows` is the scope's rows it
 * reads at, which the fills of one scope share (`scopeRowsOf`).
 */
function fillPartsOf(plan, fill, kind, handedBytes, length) {
  // An input of the reference is read on the reference's cells, at the rows its file stores.
  const scope = cellsOfInput(plan, fill.role);
  const cells = scope.n;
  // A gene axis's column, and an uns array of a result (its eigenvalues), are read whole: they hold no cells.
  const whole = INPUT_KINDS[kind].slot === 'var' || (kind === 'result' && resultPartSlot(plan.method, fill.role, fill.part) === 'uns');
  if (whole) return { whole: handedBytes, handed: { rows: length, rowBytes: handedBytes / Math.max(1, length) } };
  const rowBytes = handedBytes / Math.max(1, cells);
  const every = scope.digest === null && cells === scope.datasetCells;
  if (kind === 'expression' && fill.part === 'order') {
    return { own: passRowsMostBytes(cells, { modality: plan.modality !== null }), rows: scopeRowsMostBytes({ cells, every }), handed: { rows: cells, rowBytes } };
  }
  const input = plan.inputs[fill.role];
  const fromResult = 'result' in input.from;
  // A field that groups the cells (`INPUT_KINDS`: a labeling, a root's, terminal states') is read as its codes, and so
  // is each cell's group, a part read from obs of an element read as parts.
  const codes = INPUT_KINDS[kind].groups || (kind === 'result' && partOfResult(plan.method, fill.role, fill.part)?.slot === 'obs');
  const rows = readsObsmRows(plan.method, fill);
  const { rows: scopeRows, ...parts } = fillPartsMost({
    cells, every, storedRows: scope.datasetCells,
    columns: length / Math.max(1, cells), rowBytes,
    // A labeling, and the field of a cell, are read as codes; an array of rows as its numbers; any other column of
    // the cells as its values, numbers that a nullable column's mask goes with.
    numbers: !codes, mask: !codes && !rows, ownRows: fromResult && input.ownRows === true, fromResult,
  });
  return { ...parts, rows: scopeRows };
}

/**
 * Whose rows a fill of `plan` reads at, which the fills of one scope under
 * way at once share (`compute-reads.js` `scopeRows`, `elementRows`): a
 * result's element read on other cells than its own among its result's
 * cells, anything else at the store's rows.
 */
function scopeRowsOf(plan, fill) {
  const input = plan.inputs[fill.role];
  if (input !== undefined && 'result' in input.from && input.ownRows !== true) return `result ${input.from.result}`;
  // The reference's rows are its own reader's.
  return input?.source === 'reference' ? 'reference' : 'stored';
}

/**
 * By step of a plan's own (`chain.js` `MethodSteps`), what the reader holds
 * at most while it hands the step its inputs, all of them together: a
 * stream as it fills one (`readerBytes`), a graph as the reader said a
 * fill of it holds at its peak (`plan.checkBytes`: once a step, for its
 * parts are one read), any other input as a fill of its size holds at most
 * (`fillPartsOf`); and the scope's rows its fills read at, once for each
 * fills that share them (`scopeRowsOf`), at the most they hold.
 *
 * @returns {Map<number, number>}
 */
function fillsHeldOf(plan, own, chain, engine, decodeWorkers) {
  const held = new Map();
  const add = (step, bytes) => held.set(step, (held.get(step) ?? 0) + bytes);
  /** By step, by whose rows: the most the shared rows hold. @type {Map<number, Map<string, number>>} */
  const shared = new Map();
  const share = (step, whose, bytes) => {
    if (!shared.has(step)) shared.set(step, new Map());
    const rows = shared.get(step);
    rows.set(whose, Math.max(rows.get(whose) ?? 0, bytes));
  };
  const graphs = new Set();
  for (const fill of own.fills) {
    if (fill.pass !== undefined && fill.part !== 'order') {
      const scope = cellsOfInput(plan, fill.role);
      add(fill.step, readerBytes(plan, own.passes[fill.pass], decodeWorkers, engine.steps[fill.step].streamBytes?.[fill.input] ?? 0));
      // A pass reads its matrix's stored rows: the reference's, for a matrix of the reference.
      share(fill.step, plan.inputs[fill.role]?.source === 'reference' ? 'reference' : 'stored', scopeRowsMostBytes({ cells: scope.n, every: scope.digest === null && scope.n === scope.datasetCells }));
      continue;
    }
    const length = chain.steps[fill.step].inputLengths?.[fill.input] ?? 0;
    // An input of no elements is handed over empty: nothing is read.
    if (!readsOf(plan, fill) || length === 0) continue;
    const kind = kindOf(plan, fill);
    if (kind === 'graph') {
      if (!graphs.has(fill.step)) add(fill.step, plan.checkBytes);
      graphs.add(fill.step);
      continue;
    }
    const { rows = 0, own: rowsOwn = 0, ...parts } = fillPartsOf(plan, fill, kind, engine.steps[fill.step].inputBytes[fill.input] ?? 0, length);
    add(fill.step, fillHeldBytes({ ...parts, rows: rowsOwn }));
    if (rows > 0) share(fill.step, scopeRowsOf(plan, fill), rows);
  }
  for (const [step, rows] of shared) for (const bytes of rows.values()) add(step, bytes);
  return held;
}

/**
 * What a plan's run takes beside its programs: the reader handing over the
 * inputs each step reads (`fillMs`: the fills of one kind together, as a
 * step asks for them at once and `run.js` times them; a graph's parts are
 * one read of it), storing the arrays its kernel gives (at their declared
 * lengths: a graph's bound), and landing its result.
 */
function besideMs(plan, own, chain, engine) {
  // A result asked to be shown loads and draws each element it shows.
  let ms = landingMs(landingKindOf(plan.method, plan.outputs), plan.outputs.length, plan.params?.show === true ? shownElements(plan.outputs).length : 0);
  /** By step, then kind of fill: the elements its fills of that kind read. @type {Map<number, Map<string, number>>} */
  const read = new Map();
  for (const fill of own.fills) {
    if (!readsOf(plan, fill)) continue;
    let kinds = read.get(fill.step);
    if (kinds === undefined) read.set(fill.step, kinds = new Map());
    const kind = fillKindOf(kindOf(plan, fill), fill.part, plan.inputs[fill.role].from);
    kinds.set(kind, (kinds.get(kind) ?? 0) + (chain.steps[fill.step].inputLengths?.[fill.input] ?? 0));
  }
  for (const kinds of read.values()) for (const [kind, elements] of kinds) ms += fillMs(kind, elements);
  let bytes = 0;
  for (const { step, parts } of Object.values(own.gives)) {
    for (const output of Object.values(parts)) bytes += engine.steps[step].outputBytes[output] ?? 0;
  }
  return ms + storeMs(plan.outputs.length, bytes);
}

/**
 * The price of a run's plans.
 *
 * @param {import('./resolve.js').MethodPlan[]} plans - The run, the method asked for last
 * @param {{ownBytes?: number}} [options] - `ownBytes`: what of the working set is the run's own now (its chain,
 *   open: `kernel-run.js` `priceChain`)
 * @returns {{chain: ReturnType<typeof chainOf>, engine: (import('../worker-pool/kernel-run.js').ChainPrice|null),
 *   methodMs: Array<number|null>, ms: number|null}} `methodMs`: by plan, its programs' time with what the
 *   reader takes to hand it its inputs, storing its result and landing it (`besideMs`), what its action spends of
 *   its own (`actionMs`) and its kernel's sizing (`sizingMs`; null: a program has no rate yet)
 */
function pricePlans(plans, { ownBytes = 0 } = {}) {
  const bounded = boundedPlans(plans);
  const chain = runChain(bounded.map(runMethodOf));
  const action = plans.map(plan => actionMs(actionKindOf(plan)));
  const chains = runChainsOf(bounded);
  const reopened = reopenedBy(bounded, chains);
  const sized = plans.map(plan => (plan.reuse || plan.kept === true ? 0 : sizingMs(plan)));
  // A start of the pool's workers under way goes on while the run's first action makes its way to its chain, its
  // sizing among it: the run waits for what is left of it then, not for both.
  const first = plans.findIndex(plan => !plan.reuse && plan.kept !== true);
  const opensAfterMs = first < 0 ? 0 : action[first].beforeChainMs + sized[first];
  const whole = chain.steps.length === 0 ? null : wholeChainOf(plans);
  const engine = chain.steps.length === 0 ? null : chainsPriced(chain, chains, { ownBytes, opensAfterMs, whole });
  const methodMs = plans.map((plan, at) => {
    // A result the state shows, or one kept in this browser that its turn finds, is not computed.
    if (plan.reuse || plan.kept === true) return 0;
    let ms = 0;
    for (const step of chain.methods[at].steps) {
      const priced = engine.steps[step].ms;
      if (priced === null) return null;
      ms += priced;
    }
    return ms + besideMs(plan, chain.methods[at], chain, engine) + action[at].ms + sized[at] + reopened[at] * reopenMs();
  });
  return { chain, engine, methodMs, ms: methodMs.some(ms => ms === null) ? null : methodMs.reduce((sum, ms) => sum + ms, 0) };
}

/**
 * The chains a run's plans open, as the run opens them (`chainSplit`,
 * `run.js` `openEngine`): by chain, the indices in `plans` of the plans it
 * holds. They hold the plans that compute, a feed from one that does not
 * read from the store. A method sized by what it reads is planned without
 * its sizes until its turn plans it again (`run.js` `requires`), so of a
 * chain's plans only its first is sized when the chain opens, and such a
 * method after the first starts a chain of its own.
 *
 * @param {import('./resolve.js').MethodPlan[]} bounded - The run's plans, what each reads stored bounded (`boundedPlans`)
 * @returns {number[][]}
 */
function runChainsOf(bounded) {
  const computing = bounded.map((plan, at) => ({ plan, at })).filter(({ plan }) => !plan.reuse && plan.kept !== true);
  const position = new Map(computing.map(({ at }, index) => [at, index]));
  let chain = computing.map(({ plan, at }) => ({
    ...plan,
    runAt: at,
    feeds: Object.fromEntries(Object.entries(plan.feeds).filter(([, feed]) => position.has(feed.method)).map(([role, feed]) => [role, { ...feed, method: position.get(feed.method) }])),
  }));
  const chains = [];
  while (chain.length > 0) {
    const forecast = chain.map((plan, at) => (at > 0 && plan.method.kernel.sizedBy !== undefined ? { ...plan, shape: { ...plan.shape, sized: null } } : plan));
    const { now, later } = chainSplit(forecast);
    chains.push(now.map(plan => plan.runAt));
    chain = later.map((plan, at) => ({ ...chain[now.length + at], feeds: plan.feeds }));
  }
  return chains;
}

/**
 * By plan, the chains its computation opens after the run's earlier chain
 * closed, as the run opens them (`runChainsOf`, `run.js` `openSecondPart`):
 * one where it is the first of a later chain, one more for a second part.
 * Each waits for its gang's workers to start again (`reopenMs`); the run's
 * first chain is the engine's price (`startMs`).
 *
 * @param {import('./resolve.js').MethodPlan[]} bounded - The run's plans, what each reads stored bounded (`boundedPlans`)
 * @param {number[][]} chains - Its chains (`runChainsOf`)
 * @returns {number[]}
 */
function reopenedBy(bounded, chains) {
  const reopened = bounded.map(() => 0);
  chains.forEach((held, at) => {
    if (at > 0) reopened[held[0]]++;
    for (const k of held) if (kernelChain(sweptPlan(bounded[k])).part !== undefined) reopened[k]++;
  });
  return reopened;
}

/**
 * The steps `from` to `to` of a run's chain as a chain of their own, as
 * the run opens it: an input an earlier chain's step made is read from the
 * store, handed over at the most that step declares.
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps - The run's chain's
 * @param {number} from
 * @param {number} to
 * @returns {import('../../numerics/engine/chain.js').StepRequest[]}
 */
function stepsFrom(steps, from, to) {
  // The first chain reads nothing an earlier one made.
  const declared = from === 0 ? [] : stepsPlanned(steps.slice(0, from), { transport: chainTransport(), workers: 1 });
  return steps.slice(from, to).map(step => {
    const inputLengths = { ...step.inputLengths };
    /** @type {Record<string, {step: number, output: string}>} */
    const links = {};
    for (const [input, link] of Object.entries(step.links ?? {})) {
      if (link.step >= from) links[input] = { ...link, step: link.step - from };
      else inputLengths[input] = declared[link.step].specs[link.output].length;
    }
    if (step.streams === undefined) return { ...step, inputLengths, links };
    // A stream read of an output stream is of a step of the same method, so of the same chain.
    const streams = Object.fromEntries(Object.entries(step.streams).map(([name, cut]) => [name, 'from' in cut ? { ...cut, from: { ...cut.from, step: cut.from.step - from } } : cut]));
    return { ...step, inputLengths, links, streams };
  });
}

/**
 * The engine's price of a run's chain as the run opens it: each of its
 * chains (`runChainsOf`) planned on its own against the room, on the
 * workers the room allows it (`kernel-run.js` `planFor`: handed over, every
 * worker holds the whole arena, so a chain of small buffers after one of
 * large ones runs on more workers than the two would together), with its
 * second parts (`withSecondParts`). One price of them: their steps as the
 * run's chain's, their times added, their most of each; `chains`, by chain
 * its steps and what it holds at its peak.
 *
 * @param {ReturnType<typeof chainOf>} chain
 * @param {number[][]} chains - Its chains (`runChainsOf`)
 * @param {{ownBytes: number, opensAfterMs: number, whole: ReturnType<typeof chainOf>|null}} options
 * @returns {import('../worker-pool/kernel-run.js').ChainPrice & {chains: Array<{from: number, to: number, peakBytes: number}>}}
 */
function chainsPriced(chain, chains, { ownBytes, opensAfterMs, whole }) {
  const starts = [0, ...chains.slice(1).map(held => chain.methods[held[0]].steps[0]), chain.steps.length];
  const prices = [];
  for (let at = 0; at + 1 < starts.length; at++) {
    const [from, to] = [starts[at], starts[at + 1]];
    const alone = starts.length === 2;
    let priced = priceChain(alone ? chain.steps : stepsFrom(chain.steps, from, to), {
      ownBytes, opensAfterMs, bounded: spillBounded(chain, from, to), whole: whole === null ? null : alone ? whole.steps : stepsFrom(whole.steps, from, to),
    });
    // A later chain waits for its gang's workers to start again, which is priced apart (`reopenMs`).
    if (at > 0 && priced.startMs > 0) {
      const less = ms => (ms === null ? null : ms - priced.startMs);
      priced = { ...priced, ms: less(priced.ms), startMs: 0, steps: priced.steps.map((step, k) => (k === 0 ? { ...step, ms: less(step.ms) } : step)) };
    }
    prices.push({ from, to, price: withSecondParts(priced, chain, { ownBytes, whole, from, to }) });
  }
  const each = prices.map(({ price }) => price);
  const most = key => Math.max(...each.map(price => price[key]));
  return {
    ...each[0],
    ms: each.some(price => price.ms === null) ? null : each.reduce((sum, price) => sum + price.ms, 0),
    peakBytes: most('peakBytes'),
    workers: most('workers'),
    memoryBits: /** @type {32|64} */ (most('memoryBits')),
    estimated: each.some(price => price.estimated),
    upTo: each.some(price => price.upTo),
    limit: each.find(price => price.limit !== null)?.limit ?? null,
    residentBytes: most('residentBytes'),
    outputStreams: prices.flatMap(({ from, price }) => price.outputStreams.map(stream => ({ ...stream, step: stream.step + from }))),
    spilledBytes: most('spilledBytes'),
    steps: each.flatMap(price => price.steps),
    chains: prices.map(({ from, to, price }) => ({ from, to, peakBytes: price.peakBytes })),
  };
}

/**
 * The reader's facts of a matrix as a pass over `cells` rows would have them, fewer or more than its own: its entries
 * by their share (its cost, `costOf`).
 */
function factsAt(facts, cells) {
  const share = facts.rows === 0 ? 0 : cells / facts.rows;
  return { ...facts, rows: cells, entries: Math.ceil(facts.entries * share), entriesExact: false };
}

/**
 * What making plan `at`'s result again would cost (`plans`: the run it was
 * made in, as its chain had them), as its record says to the store's room
 * (`data/kept/computed-store.js` `finish`): its price once nothing kept
 * parts hold now is there any more. Null for a method that reads no matrix
 * (its run's own time says it), and while a program has no rate.
 *
 * @param {Array<import('./resolve.js').MethodPlan & {majors?: Object|null}>} plans
 * @param {number} at
 * @param {{ownBytes?: number}} [options] - `ownBytes`: the memory of the chain that made it, open still and given
 *   back before any remake (`pricePlans`)
 * @returns {number|null} Milliseconds
 */
export function remakeMsOf(plans, at, { ownBytes = 0 } = {}) {
  if (matrixRoleOf(plans[at]) === null) return null;
  return pricePlans(plans.map((plan, k) => (k === at ? { ...plan, remake: true } : plan)), { ownBytes }).methodMs[at];
}

/** `plans` as they would be on `cells` cells, fewer or more than their own: every size scaled, every rule asked again. */
function plansAt(plans, cells) {
  const all = plans[plans.length - 1].shape.cells;
  return plans.map(plan => {
    // What a run makes on the reference is of the reference's cells, whatever share of the dataset open it runs on.
    if (plan.source === 'reference') return plan;
    const shape = {
      ...plan.shape,
      cells: Math.max(1, Math.round((plan.shape.cells * cells) / all)),
      ...(plan.shape.entriesMost === undefined ? {} : { entriesMost: Math.ceil((plan.shape.entriesMost * cells) / all) }),
    };
    if (matrixRoleOf(plan) === null) return { ...plan, shape, resolved: plan.params === null ? plan.resolved : plan.method.kernel.resolve(plan.params, shape) };
    const facts = factsAt(plan.facts, shape.cells);
    shape.expression = { ...plan.shape.expression, entries: facts.entries };
    const selection = plan.selection === null || plan.selection === undefined ? plan.selection : { ...plan.selection, facts: factsAt(plan.selection.facts, shape.cells) };
    return { ...plan, shape, facts, selection, majors: null, resolved: plan.params === null ? plan.resolved : plan.method.kernel.resolve(plan.params, shape) };
  });
}

/**
 * The chain of a run's plans as it would be on every cell of the dataset
 * (`plansAt` at the scope's `datasetCells`), or null where the plans are of
 * every cell already: the largest share of the cells, whose plan bounds the
 * plan of each share where it fits the room (`kernel-run.js` `planFor`), so a
 * smaller share never holds more than a larger one. The price and the run
 * ask it alike.
 *
 * @param {import('./resolve.js').MethodPlan[]} plans
 * @returns {ReturnType<typeof chainOf>|null}
 */
export function wholeChainOf(plans) {
  const last = plans[plans.length - 1];
  return last.shape.cells >= last.scope.datasetCells ? null : chainOf(plansAt(plans, last.scope.datasetCells));
}

/** The most cells of the scope a run with a limit would fit at, with its price there; null when it fits at none. */
function smallerOf(plans) {
  const fits = cells => {
    try {
      const at = plansAt(plans, cells);
      const priced = pricePlans(at);
      return priced.engine === null || priced.engine.limit === null ? { ...priced, peakBytes: peakBytesOf(at, priced.chain, priced.engine) } : null;
    } catch {
      // A size its programs refuse (fewer cells than neighbors) is no size it fits at.
      return null;
    }
  };
  let low = 0;
  let high = plans[plans.length - 1].scope.n;
  let best = null;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    const priced = fits(middle);
    if (priced === null) {
      high = middle;
    } else {
      low = middle;
      best = { cells: middle, ms: priced.ms, peakBytes: priced.peakBytes };
    }
  }
  return best;
}

/** A run's time in words: about, or up to about where the data decide how much of its work it does (`upTo`). */
const about = (ms, upTo = false) => (ms === null ? 'time not known yet' : `${upTo ? 'up to ' : ''}about ${formatDuration(ms)}`);

const timesOf = count => (count === 1 ? 'once' : count === 2 ? 'twice' : formatCountOf(count, 'time'));

/**
 * How a run that traverses the matrix more than once reads it, in words:
 * once, holding what it read (and how much), on every traversal, or up to
 * as many where a later traversal depends on what an earlier found
 * (`fewestReads`, the reads it makes at least); null for a run that
 * traverses it once or not at all.
 */
function readingWords(price, fewestReads) {
  if (price.passes <= 1) return null;
  if (price.matrixReads < price.passes) return `reads the matrix ${timesOf(price.matrixReads)}, holding ${formatBytes(price.residentBytes)}`;
  // A traversal made only where an earlier one found what it needs (seurat_v3's second, where a pair passed its clip).
  if (fewestReads < price.matrixReads) return `reads the matrix up to ${timesOf(price.matrixReads)}`;
  return `reads the matrix ${timesOf(price.matrixReads)}`;
}

/**
 * What an input of a plan reads, in the words of its kind (`INPUT_KINDS`),
 * as the status line names it: an element by its key, a matrix as Data
 * mapping names it, every gene; null for what names nothing to read (no
 * labeling: every cell together; the gene families, which a matrix's
 * genes are read for).
 *
 * @param {string} kind
 * @param {{slot: string, key: string|null, modality: string|null}} input
 * @returns {string|null}
 */
function readWords(kind, input) {
  if (kind === 'expression') return expressionMatrixName(matrixValue(/** @type {any} */ (input)));
  if (kind === 'families') return null;
  if (input.key === null) return kind === 'genes' ? 'every gene' : null;
  return input.key;
}

/**
 * The plans of a run that the asked one reads from, through each input another plan of the run feeds, leaving out
 * the input `without` (`{at, role}`: the plan at `at`, its input `role`): their positions.
 *
 * @param {import('./resolve.js').MethodPlan[]} plans
 * @param {{at: number, role: string}|null} without
 * @returns {Set<number>}
 */
function plansRead(plans, without = null) {
  const read = new Set();
  const visit = at => {
    if (read.has(at)) return;
    read.add(at);
    for (const [role, fed] of Object.entries(plans[at].feeds)) {
      if (without === null || without.at !== at || without.role !== role) visit(fed.method);
    }
  };
  visit(plans.length - 1);
  return read;
}

/**
 * The latent spaces a run's plans that compute passed over (`MethodPlan.passedOver`), as a price says them: the
 * method and its option that would name one, the keys, and the steps the run makes only because that option was left
 * to Automatic (each a method's id, in the run's order), which naming one of the keys leaves out.
 *
 * @param {import('./resolve.js').MethodPlan[]} plans
 * @returns {Array<{method: string, option: string, keys: string[], instead: string[]}>}
 */
function passedOverOf(plans) {
  const computes = plan => !plan.reuse && plan.kept !== true;
  return plans.flatMap((plan, at) => (computes(plan) ? plan.passedOver.map(({ role, keys }) => {
    const kept = plansRead(plans, { at, role });
    const instead = plans.filter((each, index) => !kept.has(index) && computes(each)).map(each => each.method.id);
    return { method: plan.method.id, option: plan.method.inputs.find(input => input.role === role).option, keys, instead };
  }) : []));
}

/**
 * The words of what a run's latent options left to Automatic passed over: naming one is the other way to run it.
 *
 * @param {ReturnType<typeof passedOverOf>} passedOver
 * @param {string} asked - The asked method's id
 */
function passedOverWords(passedOver, asked) {
  return passedOver.map(({ method: id, option, keys, instead }) => {
    const method = methodOf(id);
    const where = id === asked ? method.options.entry(option).label : `${method.options.entry(option).label} of ${method.title}`;
    const leaves = instead.length === 0 ? '' : `: no ${instead.map(each => methodOf(each).title).join(' or ')} first`;
    return `or set ${where} to the stored ${keys.join(' or ')}${leaves}`;
  });
}

/**
 * The one line a price is said in (the form's status line); `fewestReads`: the reads of the matrix it makes at least;
 * `spill`: what the chain keeps aside in this browser's storage (`bytes`, `kernel-run.js` `ChainPrice` `spilledBytes`)
 * and whether that rests on lengths a first part makes (`bounded`, `spillBounded`).
 */
function wordsOf(plans, price, fewestReads, spill) {
  const asked = plans[plans.length - 1];
  const first = plans.slice(0, -1).filter(plan => !plan.reuse && plan.kept !== true);
  const parts = [];
  const stale = first.filter(plan => plan.why === 'out of date');
  const needed = first.filter(plan => plan.why === 'needs');
  if (stale.length > 0) parts.push(`${stale.map(plan => plan.method.title).join(' and ')} ${stale.length === 1 ? 'is' : 'are'} out of date`, `${stale.length === 1 ? 'updates it' : 'updates them'} first`);
  if (needed.length > 0) parts.push(`Needs ${needed.map(plan => plan.method.title).join(' and ')}`);
  // A line that starts with what it reads starts with its name as the data have it (`cell_type`), not capitalized.
  let named = false;
  if (first.length === 0) {
    const read = asked.method.inputs.find(input => input.option !== null && readWords(input.kind, asked.inputs[input.role]) !== null);
    if (read !== undefined) parts.push(readWords(read.kind, asked.inputs[read.role]));
    named = read !== undefined;
    parts.push(formatCountOf(asked.scope.n, 'cell'));
  }
  parts.push(plans.every(plan => plan.reuse || plan.kept === true) ? 'computed already' : about(price.ms, price.upTo));
  const reading = readingWords(price, fewestReads);
  if (reading !== null) parts.push(reading);
  // An output stream the room does not hold is kept aside in this browser's storage while the run reads it. Planned
  // at a second part's most, it is what the run may keep, at most: the run plans that part at what its first made.
  if (spill.bytes > 0) parts.push(`${spill.bounded ? 'may keep up to' : 'keeps'} ${formatBytes(spill.bytes)} aside in this browser's storage while it runs`);
  parts.push(...passedOverWords(price.passedOver, asked.method.id));
  if (price.roomBytes > 0 && price.peakBytes >= price.roomBytes * MEMORY_SAID_FROM) parts.push(formatBytes(price.peakBytes));
  let line = parts.join(' · ');
  if (!named) line = upperFirst(line);
  if (price.limit !== null) {
    line += ` · ${price.limit.words}`;
    if (price.smaller !== null) line += ` Or ${formatCountOf(price.smaller.cells, 'cell')}: ${about(price.smaller.ms)}.`;
  }
  return line;
}

/**
 * Whether what a run's chain keeps aside rests on lengths a first part makes: a method in two parts (`chain.js`
 * `MethodSteps.part`) of its steps `from` to `to` is priced at the most its second part can hold, and the run plans
 * that part, what it holds and what it keeps aside, once the first has made it (`run.js` `openSecondPart`).
 *
 * @param {ReturnType<typeof chainOf>} chain
 * @param {number} [from]
 * @param {number} [to]
 */
const spillBounded = (chain, from = 0, to = chain.steps.length) => chain.methods.some(method => method.part !== null && method.steps[0] >= from && method.steps[0] < to);

/**
 * The steps of the second part of method `at` of a run's chain (`chain.js`
 * `partSteps`) as a price plans it, before its first part has run: handed
 * the most each output of its first part can hold, its declared length.
 *
 * @param {ReturnType<typeof chainOf>} chain
 * @param {number} at - A method of it in two parts
 */
export function secondPartSteps(chain, at) {
  const planned = stepsPlanned(chain.steps, { transport: chainTransport(), workers: 1 });
  return partSteps(chain.steps, chain.methods[at], from => planned[from.step].specs[from.output].length).steps;
}

/**
 * The price of a run's chain with the second part of each method in two
 * parts planned as the run plans it: on a chain of its own (`chain.js`
 * `partSteps`, `run.js` `openSecondPart`), handed what its first part made
 * (here the most it can make), on as many workers as the room allows it
 * alone, bounded by the same part of the run's chain on every cell of the
 * dataset where the run is of a share of them (`wholeChainOf`). That chain may hold more than the whole one did (handed over,
 * what it is handed is in each worker's arena), keep aside what the whole
 * chain held, or not fit where the whole did: the price says the most of
 * each, and the first limit met.
 *
 * @param {import('../worker-pool/kernel-run.js').ChainPrice} asOne - The chain planned as one
 * @param {ReturnType<typeof chainOf>} chain
 * @param {{ownBytes?: number, whole?: ReturnType<typeof chainOf>|null, from?: number, to?: number}} [options] -
 *   `whole`: the run's chain on every cell of the dataset (`wholeChainOf`), whose parts bound the plans of the run's;
 *   `from`, `to`: the steps of the chain the run opens that `asOne` is the price of (`runChainsOf`)
 * @returns {import('../worker-pool/kernel-run.js').ChainPrice}
 */
function withSecondParts(asOne, chain, { ownBytes = 0, whole = null, from = 0, to = chain.steps.length } = {}) {
  const parted = chain.methods.map((method, at) => ({ method, at })).filter(({ method }) => !method.reuse && method.part !== null && method.steps[0] >= from && method.steps[0] < to);
  if (parted.length === 0) return asOne;
  let price = asOne;
  for (const { at } of parted) {
    const part = priceChain(secondPartSteps(chain, at), { ownBytes, bounded: true, whole: whole === null ? null : secondPartSteps(whole, at) });
    price = {
      ...price,
      peakBytes: Math.max(price.peakBytes, part.peakBytes),
      spilledBytes: Math.max(price.spilledBytes, part.spilledBytes),
      limit: price.limit ?? part.limit,
    };
  }
  return price;
}

/**
 * What the passes of a run's plans that compute read, as a price says it:
 * the traversals, those that read the matrix from its source (the rest
 * read what the run holds of it), the bytes fetched over those, what kept
 * parts hold of the matrices read already and what the run adds to them,
 * and which matrix the run reads (the last of its methods that reads one).
 */
function passesPriced(plans, chain, engine) {
  const said = { passes: 0, matrixReads: 0, fewestReads: 0, downloadBytes: 0, keptBytes: 0, keepsBytes: 0, reads: null };
  plans.forEach((plan, at) => {
    const role = matrixRoleOf(plan);
    if (role === null || plan.reuse || plan.kept === true) return;
    const own = chain.methods[at];
    // Each step's reads of its own pass; a later step's are all later ones (`chain.js`).
    let t = 0;
    let first = null;
    for (const step of own.steps) {
      const fill = own.fills.find(each => each.step === step && each.pass !== undefined && each.part !== 'order');
      if (fill === undefined) continue;
      const pass = own.passes[fill.pass];
      first ??= pass;
      const { traversals, reads, fewestReads } = engine.steps[step];
      said.passes += traversals;
      said.matrixReads += reads;
      said.fewestReads += fewestReads;
      for (let end = t + reads; t < end; t++) said.downloadBytes += traversalCost(pass.facts, t, false).bytes;
    }
    if (first === null) return;
    const cost = costOf(first.facts);
    said.keptBytes += cost.keptBytes;
    said.keepsBytes += cost.keepsBytes;
    const input = plan.inputs[role];
    said.reads = { matrix: matrixValue(/** @type {any} */ (input)), modality: input.modality, orientation: first.facts.orientation, values: plan.resolved.params?.values ?? null };
  });
  return said;
}

/**
 * The gene selection a plan reads (its `genes` input), as a price names
 * it: its key (null: every gene), and whether a computation makes it or
 * made it; null for a method that reads none.
 *
 * @param {import('./resolve.js').MethodPlan} plan
 */
function genesRead(plan) {
  const input = plan.method.inputs.find(each => each.kind === 'genes');
  if (input === undefined) return null;
  const read = plan.inputs[input.role];
  return { key: read.key, computed: read.key !== null && 'result' in read.from };
}

/**
 * The most a run holds at once: of each chain it opens (`chainsPriced`),
 * what the chain holds at its peak and, beside it, the most the reader
 * holds while it hands a step of that chain its inputs, all of them
 * together (`fillsHeldOf`).
 */
function peakBytesOf(plans, chain, engine) {
  if (engine === null) return 0;
  const decode = passDecodeWorkers();
  const fills = engine.chains.map(() => 0);
  plans.forEach((plan, at) => {
    if (plan.reuse || plan.kept === true) return;
    for (const [step, bytes] of fillsHeldOf(plan, chain.methods[at], chain, engine, decode)) {
      const held = engine.chains.findIndex(({ from, to }) => step >= from && step < to);
      fills[held] = Math.max(fills[held], bytes);
    }
  });
  return Math.max(...engine.chains.map(({ peakBytes }, held) => peakBytes + fills[held]));
}

/**
 * The price of a run, as every reader takes it.
 *
 * @param {import('./resolve.js').MethodPlan[]} given
 * @returns {{ms: number|null, startMs: number, peakBytes: number, downloadBytes: number, passes: number, matrixReads: number, residentBytes: number,
 *   keptBytes: number, keepsBytes: number, reads: null|{matrix: string, modality: string|null, orientation: 'cells'|'genes', values: string|null},
 *   workers: number, transport: 'shared'|'handed',
 *   estimated: boolean, upTo: boolean, cells: number, steps: Array<{method: string, title: string, ms: number|null, why: string, reuse: boolean}>,
 *   fetchBytes: number, resolved: Object, genes: null|{key: string|null, computed: boolean},
 *   limit: null|{what: string, words: string}, smaller: null|{cells: number, ms: number|null, peakBytes: number},
 *   passedOver: Array<{method: string, option: string, keys: string[], instead: string[]}>, words: string}}
 *   `startMs`: what the run waits for the pool's workers to start where they are not running when it opens its
 *   chain (part of `ms`, and of its first step's: `kernel-run.js` `ChainPrice`); `upTo`: `ms` is of the most the run
 *   does, a step's work the data decide (steps until a change is small), said "up to"; `passes`: the traversals of the matrix the run makes; `matrixReads`: those that read it from its source (the
 *   rest read what the run holds of it); `residentBytes`: what the run holds of the matrix to read it once (part of
 *   `peakBytes`; 0 when it reads it on every traversal); `downloadBytes`: what it fetches (not what it decodes);
 *   `keptBytes`: what this browser's kept parts hold of what it reads; `keepsBytes`: what it adds to them; `reads`:
 *   the matrix it reads and the values it computes from (null: it reads none); `fetchBytes`: what its passes over the
 *   matrix fetch over the link (0 for a file of this machine, or one this browser keeps); `resolved`: the params the
 *   asked method's recipe holds, every choice left to the data resolved (a flavor `auto`, the target it normalizes
 *   to as `target_sum`, absent where its values do not normalize); `genes`: the gene selection it reads (`key` null:
 *   every gene; `computed`: a computation makes it, or made it), null for a method that reads none; `passedOver`: the
 *   stored latent spaces an option left to Automatic passed over (`passedOverOf`), the other way to run it
 */
export function priceOfPlans(given) {
  // What a run makes on the reference first (`MethodPlan.inner`) is priced in its place, before the plan that reads it.
  const { plans, at: placed } = withInner(given);
  const { chain, engine, methodMs: placedMs, ms } = pricePlans(plans);
  // By plan given: its own time with what is made for it on the reference.
  const methodMs = given.map((plan, at) => {
    const from = at === 0 ? 0 : placed[at - 1] + 1;
    const own = placedMs.slice(from, placed[at] + 1);
    return own.some(each => each === null) ? null : own.reduce((sum, each) => sum + each, 0);
  });
  const computing = plans.filter(plan => !plan.reuse && plan.kept !== true);
  // A pass whose genes with entries the reader does not know yet is priced over every selected gene: where a step's
  // work follows that count (it would be less over none), the price is an estimate until they are counted.
  const unknownCount = computing.some(unknownGenesWithEntries)
    && pricePlans(plans.map(plan => ({ ...plan, unknownGenesAs: 0 }))).ms !== ms;
  // A pass that fetches at a pace no pass has measured of the host is priced at the link's round trips: an estimate
  // until one has.
  const unknownPace = computing.some(unknownPassPace);
  const limit = engine?.limit ?? null;
  const passed = engine === null ? passesPriced([], chain, engine) : passesPriced(plans, chain, engine);
  const price = {
    ms,
    startMs: engine?.startMs ?? 0,
    peakBytes: peakBytesOf(plans, chain, engine),
    // What the run fetches of the dataset: its reads of the file's elements, at what the store keeps of them
    // (`resolve.js` `readBytes`), and its passes' fetches.
    downloadBytes: computing.reduce((sum, plan) => sum + plan.readBytes, 0) + passed.downloadBytes,
    passes: passed.passes,
    matrixReads: passed.matrixReads,
    residentBytes: engine?.residentBytes ?? 0,
    keptBytes: passed.keptBytes,
    keepsBytes: passed.keepsBytes,
    reads: passed.reads,
    fetchBytes: passed.downloadBytes,
    resolved: plans[plans.length - 1].resolved.params,
    genes: genesRead(plans[plans.length - 1]),
    workers: engine?.workers ?? 1,
    transport: engine?.transport ?? chainTransport(),
    estimated: (engine?.estimated ?? false) || unknownCount || unknownPace,
    upTo: engine?.upTo ?? false,
    cells: given[given.length - 1].scope.n,
    steps: given.map((plan, at) => ({ method: plan.method.id, title: stepTitle(plan.method, plan.sweep), ms: methodMs[at], why: plan.why, reuse: plan.reuse || plan.kept === true })),
    limit: limit === null ? null : { what: limit.what, words: limit.words },
    smaller: limit === null ? null : smallerOf(plans),
    passedOver: passedOverOf(plans),
    roomBytes: engine?.roomBytes ?? 0,
    words: '',
  };
  price.words = wordsOf(plans, price, passed.fewestReads, { bytes: engine?.spilledBytes ?? 0, bounded: spillBounded(chain) });
  const { roomBytes: _room, ...said } = price;
  return Object.freeze(said);
}

/**
 * A run's plans with what each makes on the reference first
 * (`MethodPlan.inner`) placed before it, each feed naming its maker's place
 * among them (an inner plan's feeds name the plans of its own list); `at`:
 * the place of each plan given. The plans themselves where none makes any.
 *
 * @template {{feeds: Record<string, {method: number}>, inner?: Array<any>}} P
 * @param {P[]} plans
 * @returns {{plans: P[], at: number[]}}
 */
function withInner(plans) {
  if (!plans.some(plan => (plan.inner ?? []).length > 0)) return { plans, at: plans.map((_, at) => at) };
  const shifted = (feeds, place) => Object.fromEntries(Object.entries(feeds).map(([role, feed]) => [role, { ...feed, method: place(feed.method) }]));
  const out = [];
  const at = [];
  for (const plan of plans) {
    const offset = out.length;
    for (const each of plan.inner ?? []) out.push({ ...each, feeds: shifted(each.feeds, method => method + offset) });
    at.push(out.length);
    out.push({ ...plan, feeds: shifted(plan.feeds, method => at[method]) });
  }
  return { plans: out, at };
}

/**
 * What a run of `compute.<method>` would cost here, before it starts.
 *
 * @param {ReturnType<typeof import('./resolve.js').createResolver>} resolver - What resolves a run against the
 *   state shown (the page's, `actions.js`)
 * @param {string} type - `compute.<method>`
 * @param {Object} [params] - The options that are not at their default
 * @param {{signal?: AbortSignal|null, reference?: Object|null}} [options] - `reference`: a holder of the reference the
 *   method reads, open (`reference.js` `peek`); none: a method that reads one is refused, not priced
 * @returns {Promise<ReturnType<typeof priceOfPlans>>} Rejects with the refusal Run itself would give (an array
 *   that is not there, a name the file stores); never for the run's size
 */
export async function priceRun(resolver, type, params = {}, { signal = null, reference = null } = {}) {
  const method = METHODS.find(each => each.action === type);
  if (method === undefined) throw new RangeError(`"${type}" is no method's action.`);
  const plans = await resolver.runPlans(method, { ...method.options.defaults(), ...params }, { signal, pricing: true, reference });
  // A price sizes its kernel as a run does: a measurement of the sizing as good as a run's.
  for (const plan of plans) noteSized(plan);
  return priceOfPlans(plans);
}
