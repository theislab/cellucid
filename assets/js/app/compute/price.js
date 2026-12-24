/**
 * @fileoverview What a run costs before it starts: one price, read by the
 * form's status line, `compute.price`, the estimate an agent's heavy-work
 * card is judged by, the queue's progress and the job's plan line.
 *
 * A price is made of the run's own plan (`resolve.js` `runPlans`: the
 * method with what it needs first, each resolved against the state shown):
 * the engine prices each chain of their programs the run opens, planned on
 * its own as the run plans it (`runChainsOf`, `worker-pool/kernel-run.js`
 * `priceChainSteps`: time from what each phase costs on this machine, the bytes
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
 * page measured, each no less than a run stated cheaper (`measured-times.js`
 * `nearestMeasuredMs`, the one rule `sizedMs` prices by too). What the engine trades memory for time with (more workers,
 * a stream held) is chosen once for every share: a share's chain is
 * planned with the choices of the same chain on every cell of the dataset
 * (`wholeOf`, `kernel-run.js` `planFor`), so its time, memory and
 * download are those choices' counts of fewer cells. The reader's fills
 * of a share hold no more than every cell's (`fillsHeldOf`, `fill-held.js`
 * `fillPartsMost`). Its memory has one exception: where every cell fits the
 * room on no number of workers, a share is planned on the most workers and
 * streams its own memory allows (`planFor`), so a smaller share may hold
 * more than a larger one on a dataset too large to run whole here.
 *
 * **The memory at its peak** is the engine's (the arena of the chain the
 * run holds then) and what the reader holds beside it at once: the fills
 * of one step run together (`kernel-run.js` `Chain.run` asks for every
 * input of a step at once), so the step of that chain whose fills hold the
 * most is added, each fill by the one rule of what a fill holds
 * (`data/anndata/reader/fill-held.js`), which the reader counts its fills
 * by. That peak is what the room is judged by: a run whose peak is more
 * than the page may use has a `limit`, and the cells it would fit at are
 * those whose peak the room holds (`limitOf`).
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
 * **Read once or on every traversal.** A run that traverses the matrix more
 * than once, in one step or in several, holds what its first traversal read
 * where the memory room has space for it, all of it or its first blocks (the
 * engine's plan, `kernel-run.js`): a later traversal reads the rest alone.
 * The price says which way the run goes (`matrixReads` against `passes`) and
 * what holding it takes (`residentBytes`, part of `peakBytes`), in its words
 * too.
 *
 * @module app/compute/price
 */

import { STATED_WORKER_START_MS, chainTransport, kernelPace, neededWords, notePartMade, partMadeOf, passEntryNs, passIntakeNs, priceChainSteps } from '../worker-pool/kernel-run.js';
import { poolWorkerCount, workersStartMs } from '../worker-pool/worker-pool.js';
import { formatBytes, formatCount, formatCountOf } from '../../utils/format-units.js';
import { SAMPLES_FITTED, keepSample, medianOf, sizedMs, usualOf } from '../../utils/measured-times.js';
import { upperFirst } from '../../utils/text-case.js';
import { plainSentence } from '../actions/targets/names.js';
import { finishStepsInSlices } from '../analysis/shared/concurrency-utils.js';
import { cacheRoomBytes, residencyBudgetBytes, workingSetBytes } from '../../data/memory-budget.js';
import { matrixValue } from '../../data/anndata/element-slots.js';
import { passReadMs } from '../../data/anndata/subsample-plan.js';
import { decodeWorkerCount } from '../../formats/io/decode-pool.js';
import { fillHeldBytes, fillPartsMost, graphFillMostBytes, graphRowsMostBytes, passHeldBytes, passRowsMostBytes, scopeRowsMostBytes } from '../../data/anndata/reader/fill-held.js';
import { expressionMatrixName } from '../../data/data-mapping.js';
import { genesHeldWords } from '../../data/gene-overlap.js';
import { READ_AHEAD } from '../../numerics/engine/handoff.js';
import { BY_CELLS, BY_GENES } from '../../numerics/pass/cuts.js';
import { majorsAt, majorsOf, passCutOf } from '../../numerics/pass/majors.js';
import { packedMostBytes } from '../../numerics/pass/packed.js';
import { stepsPlanned } from '../../numerics/engine/chain.js';
import { kernelChain, partSteps, passKey, runChain, secondPartMade } from './chain.js';
import { INPUT_KINDS, inputOfRole, inputsAt, stepTitle } from './methods/define-method.js';
import { METHODS, methodOf } from './methods/index.js';
import { readAsItIs } from './input-cells.js';
import { shownElements } from './landing.js';
import { genesWords } from './describe.js';
import { INPUT_FORMS, everyGeneRead, inputFormOf } from './recipe.js';
import { forgetLandings, landingKindOf, landingMs } from './landing-cost.js';
import { bytesOfWords, isLeast, timeSaid } from './price-said.js';
import { outputPart, partsRecordOf } from './structures.js';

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
 * flags reading QC metrics'); `own`: the labels of a field of the person's
 * own, which this page lays out on the run's cells and hands over itself;
 * `expression:order`: a pass's order, which the
 * reader makes from the scope's rows. Once the page has handed over fills
 * of a kind, what it measured takes their place (`noteFill`).
 */
export const STATED_FILLS = Object.freeze({
  read: Object.freeze({ readMs: 6, elementNs: 22 }),
  computed: Object.freeze({ readMs: 4, elementNs: 6 }),
  graph: Object.freeze({ readMs: 6, elementNs: 60 }),
  'graph:computed': Object.freeze({ readMs: 10, elementNs: 36 }),
  result: Object.freeze({ readMs: 6.5, elementNs: 20 }),
  own: Object.freeze({ readMs: 1, elementNs: 12 }),
  'expression:order': Object.freeze({ readMs: 10, elementNs: 20 }),
});

/** What a fill of the kind `kind` (`fillKindOf`) costs before one was measured: its own (`STATED_FILLS`), else its form's (`:computed`, `:own`), else a read of the file. */
const statedFill = kind => STATED_FILLS[kind] ?? STATED_FILLS[kind.slice(kind.lastIndexOf(':') + 1)] ?? STATED_FILLS.read;

/**
 * What the thread that fills a pass's stream spends on an entry before this
 * page measured one (`passEntryNs`), by how the pass reads: by cells it
 * filters, puts in canonical form and copies each entry; by genes the
 * decode workers cut each gene's run of the pass rows, and it copies what
 * they give. Stated from Suo's first traversal by genes (developer doc 40, the matrix pass,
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
 * by cells (developer doc 40, the matrix pass, has the measurements).
 */
export const STATED_PASS_INTAKE_NS = 0.7;

/**
 * What a browser takes of its own for a request of a pass, in milliseconds
 * between the ends of two, however near and fast the host is and however
 * many run at once: its threads pass each one on. Stated for the passes
 * before the first that measures the host (`passRequestMs`): a matrix of
 * many small chunks is read at this pace from a host of this machine
 * (developer doc 40, the matrix pass, has the measurement).
 */
export const STATED_REQUEST_MS = 0.35;

/** The same on a machine whose pace is not known, at the most one was measured to take: what a time said as a ceiling is made of. */
export const STATED_REQUEST_MOST_MS = 0.6;

/**
 * What storing a result takes before this page stored one: a time an
 * element (each is put on its own, a round trip to the reader and a write
 * of its own; the record written after them is part of the last) and a
 * time a byte of its elements, measured (developer doc 40, the price).
 */
export const STATED_STORE = Object.freeze({ elementMs: 1.5, bytesPerMs: 6.75e5 });

/**
 * What a method's action spends of its own before this page measured one
 * of its kind (`actionKindOf`), in milliseconds (`run.js` `ActionTime`):
 * everything of its run besides its programs, the reader's fills, storing,
 * landing and the wait for the pool's workers to start, until its result
 * has landed -- its stages: its plans resolved, its result claimed, the
 * reader's plan of its pass and the positions of the genes it reads, its
 * answer read, the history's reading of its inputs -- the same for each run
 * of a method whatever its size; and of that, what comes before it opens
 * its chain (`beforeChainMs`). Developer doc 40, the price, has the measurement.
 */
export const STATED_ACTION = Object.freeze({ ms: 25, beforeChainMs: 12 });

/**
 * What making a kernel's sizes from the values it reads takes besides a
 * time a cell (`kernel.sizedBy.measured`'s `cellNs`), before this page
 * measured one of its series: the plan's yields to the page between its
 * steps.
 */
export const STATED_SIZING_MS = 1;

/** The fills this page measured most recently, by what they read (`fillKindOf`), each `[elements, ms]`. @type {Map<string, Array<[number, number]>>} */
const filled = new Map();
/** The results this page stored most recently, each `[elements, bytes, ms]`. @type {Array<[number, number, number]>} */
const stores = [];
/**
 * What the actions this page measured most recently spent of their own, by kind of run (`actionKindOf`), each
 * `[ms, beforeChainMs|null]`. @type {Map<string, Array<[number, number|null]>>}
 */
const actions = new Map();
/** What the chains this page opened after a run's earlier chain closed most recently waited, each in ms. @type {number[]} */
const reopens = [];
/** The sizings this page measured most recently, by method and series (`sizingSeries`), each `[cells, ms]`. @type {Map<string, Array<[number, number]>>} */
const sizings = new Map();

/**
 * What a fill reads, as its price is measured apart: the kind of its input;
 * its part where one input reads different things (a matrix's pass order,
 * which the reader makes from the scope's rows, and its totals, which it
 * reads from an obs column); and, for any other kind, where the input is
 * from (`recipe.js` `INPUT_FORMS` `fill`): the file (decoded), a kept
 * result (read from the computed store), or a field of the person's own
 * (handed over by this page). A result's columns are one kind.
 *
 * @param {string} kind - The input's kind (`INPUT_KINDS`)
 * @param {string} part - The fill's part
 * @param {import('./recipe.js').InputFrom} from - Where the fill's values are from (`fillFrom`)
 * @returns {string}
 */
export function fillKindOf(kind, part, from) {
  if (kind === 'expression') return `${kind}:${part}`;
  const { fill } = INPUT_FORMS[inputFormOf(from)];
  return fill === 'read' || (kind === 'result' && fill === 'computed') ? kind : `${kind}:${fill}`;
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
 * start of every worker of the pool as one took a worker here
 * (`worker-pool.js` `workersStartMs`; before any, as the engine states one:
 * `kernel-run.js` `STATED_WORKER_START_MS`).
 */
export function reopenMs() {
  return reopens.length === 0 ? workersStartMs(poolWorkerCount(), STATED_WORKER_START_MS) : medianOf(reopens);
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

/** Forget what this page measured (tests). */
export function forgetMeasured() {
  forgetLandings();
  filled.clear();
  stores.length = 0;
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
 * own; for a matrix read beside it, that matrix's (`MethodPlan.beside`);
 * or for an input of the reference the reference's (`MethodPlan.sources`).
 *
 * @param {Object} plan
 * @param {string} role
 * @returns {{facts: Object|null, selection: Object|null}}
 */
function matrixFactsOf(plan, role) {
  const input = inputOfRole(plan.method, role);
  const held = input?.source === 'reference' ? plan.sources?.reference ?? null : (input?.beside ?? null) !== null ? plan.beside?.[role] ?? null : plan;
  return { facts: held?.facts ?? null, selection: held?.selection ?? null };
}

/** The cells an input of a plan is read on: the reference's for an input of it (`MethodPlan.sources`). */
function cellsOfInput(plan, role) {
  return plan.inputs[role]?.source === 'reference' ? plan.sources.reference.scope : { ...plan.scope, n: plan.shape.cells };
}

/**
 * Whether the page's memory keeps the `fetchBytes` a traversal fetches while
 * a run that holds `runBytes` goes on: its share is of what the working set
 * leaves, so it lets some go as the run takes its arena, the least recently
 * read first, and a traversal of more than it keeps finds none of the last
 * one's. `runBytes` undefined: the run is not planned yet, and is taken to
 * hold half the room.
 */
const staysInMemory = (fetchBytes, runBytes = cacheRoomBytes() / 2) => fetchBytes <= residencyBudgetBytes('fetchedRanges', globalThis, { workingSetBytes: workingSetBytes() + runBytes });

/**
 * What one traversal of a pass over `facts.rows` reads beside a run that
 * holds `runBytes`: the reader's cost where its facts are of those rows; for
 * a share priced from the facts of more of them (every cell's, `resolve.js`,
 * or the scope's for a smaller share), the cost the reader gave at the least
 * of its shares that holds them (`costAt`), so a smaller share never reads
 * more. Where the page's memory keeps all it fetches (`staysInMemory`), what
 * is there now is not fetched again, nor anything on a later traversal.
 */
function costOf(facts, runBytes) {
  const { costAt } = facts;
  const all = costAt[costAt.length - 1];
  const at = facts.rows >= all.cells ? null : costAt.find(each => each.cells >= facts.rows);
  const inMemory = facts.cost.inMemory ?? null;
  const remembered = inMemory !== null && staysInMemory(at === null ? facts.cost.fetchBytes : at.fetchBytes, runBytes);
  const cost = remembered ? { ...facts.cost, ...inMemory } : facts.cost;
  if (at === null) return cost;
  const fetchBytes = remembered ? at.inMemoryFetchBytes : at.fetchBytes;
  const ratio = (now, whole) => (whole > 0 ? now / whole : 0);
  const fetched = ratio(fetchBytes, cost.fetchBytes);
  const stored = ratio(at.storedBytes, cost.storedBytes);
  return {
    ...cost,
    storedBytes: at.storedBytes,
    fetchBytes,
    decodedBytes: at.decodedBytes,
    requests: Math.ceil(cost.requests * fetched),
    keptBytes: Math.ceil(cost.keptBytes * stored),
    keptReads: Math.ceil((cost.keptReads ?? 0) * stored),
    laterKeptReads: Math.ceil((cost.laterKeptReads ?? 0) * stored),
    keepsBytes: Math.ceil(cost.keepsBytes * fetched),
  };
}

/**
 * What traversal `t` of a pass reads beside a run that holds `runBytes` (`passReadMs`'s cost): the first
 * fetches what this browser does not hold (and a MatrixMarket folder holds
 * its rows first) and, where the source keeps what it reads, writes it
 * through to the kept parts; a later one fetches again only where the
 * source keeps nothing of what it read, and else reads what this browser
 * holds of it (`laterKeptReads`).
 * Made again (`remake`), nothing kept parts hold now is there any more: the
 * first traversal fetches it too, and keeps it again.
 */
function traversalCost(facts, t, remake, runBytes) {
  const cost = costOf(facts, runBytes);
  const fetched = cost.fetchBytes + (remake ? cost.keptBytes : 0);
  const bytes = t === 0 ? fetched + (facts.held?.ensureBytes ?? 0) : cost.repeats === 'fetch' ? fetched : 0;
  const keepsBytes = t > 0 ? 0 : remake && cost.keepsBytesPerMs !== null ? fetched : cost.keepsBytes;
  const keptReads = cost.keptReads ?? 0;
  // What the reader's last traversal of the matrix took an entry, one that fetched as this one does, most of its bytes,
  // or one that fetched nothing. One that fetches a few and reads the others here goes as neither (`streamMatrix`).
  const pace = bytes === 0 ? cost.readNs?.local : bytes > cost.storedBytes - bytes ? cost.readNs?.fetching : null;
  return {
    bytes, requests: bytes > 0 ? cost.requests + (remake ? keptReads : 0) : 0, keptReads: t > 0 ? cost.laterKeptReads ?? 0 : remake ? 0 : keptReads, keptReadMs: cost.keptReadMs,
    decodedBytes: cost.decodedBytes + (t === 0 ? facts.held?.ensureBytes ?? 0 : 0), entries: facts.entries, steps: null,
    keepsBytes, keepsBytesPerMs: cost.keepsBytesPerMs,
    readNs: pace ?? null,
  };
}

/**
 * The decode workers that decode a pass's chunks: every one the reader
 * runs, as many as the cores give (`formats/io/decode-pool.js`).
 */
const passDecodeWorkers = () => decodeWorkerCount(Infinity);

/**
 * What the browser's own threads are stated to take of a pass, on this
 * machine: at its pace once a run, or the short measure before any, has said
 * it (`kernelPace`), as stated until then.
 */
const atPace = stated => stated * (kernelPace() ?? 1);

/**
 * The link a pass's facts price its fetches over (`reader/matrix-pass.js`
 * `passLinkOf`), each request at no less than the browser itself takes for
 * one where no pass has measured the host (`STATED_REQUEST_MS`), in a time
 * said as a ceiling on a machine whose pace is not known at the most
 * (`STATED_REQUEST_MOST_MS`).
 */
function passLink(link, atMost) {
  if (link === null || (link.passRequestMs ?? null) !== null) return link;
  const own = atMost && kernelPace() === null ? STATED_REQUEST_MOST_MS : atPace(STATED_REQUEST_MS);
  return { ...link, requestCostMs: Math.max(link.requestCostMs ?? 0, own) };
}

/**
 * What the reader takes for traversal `t` of a pass, as its facts price it
 * (`reader/matrix-pass.js` `matrixPassFacts`): its fetches over the link
 * the reader prices any read of the source at (`facts.link`; none for a
 * source of this machine or one this browser keeps), at the link's
 * concurrency for work in the background (a pass reads behind the page's
 * own reads), its chunks at the rate its decoders decode, all of them
 * together (`cost.decodeBytesPerMs`), its entries and the decoded bytes it
 * takes in at what the reader spent on each in earlier passes (before one,
 * stated, at this machine's pace). `atMost`: for a time said as a ceiling (`passLink`); `runBytes`: what the run holds
 * (`costOf`).
 */
function traversalMs(facts, t, remake, atMost, runBytes) {
  const orientation = facts.orientation === 'genes' ? 'genes' : 'cells';
  const entryNs = passEntryNs(orientation) ?? atPace(STATED_PASS_ENTRY_NS[orientation]);
  return passReadMs(traversalCost(facts, t, remake, runBytes), passLink(facts.link ?? null, atMost), facts.cost.decodeBytesPerMs ?? null, entryNs, passIntakeNs() ?? atPace(STATED_PASS_INTAKE_NS));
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
 * Whether a pass at the genes of the input `genes` reads every gene: at none, or at a gene selection of every gene
 * (`everyGeneRead`), whose pass is the matrix's own. A gene list names its genes by the axis's names, whatever its key: its pass is
 * over them.
 */
const readsEveryGene = (plan, genes) => genes === null || (plan.method.inputs.find(input => input.role === genes)?.kind === 'genes' && everyGeneRead(plan.inputs[genes]));

/**
 * The reader's facts of a plan's pass over the matrix its input `matrix`
 * reads (of its own dataset: `matrixFactsOf`), at the genes of its input
 * `genes` (null: every gene).
 */
export function factsOfPass(plan, genes, matrix) {
  const { facts, selection } = matrixFactsOf(plan, matrix);
  if (genes === null || (selection?.role === genes && readsEveryGene(plan, genes))) return facts;
  if (selection?.role !== genes) throw new TypeError(`Method '${plan.method.id}': a stream reads the genes of its input '${genes}', which its plan has no pass of.`);
  return selection.facts;
}

/**
 * How a plan reads its matrix as streams (`chain.js` `Pass`), by pass
 * (`passKey`): none for a method that reads no matrix. Each is cut from
 * the matrix's majors at its genes when the run read them (`plan.majors`,
 * with the var positions read, `plan.selected`), else from the reader's
 * facts of the pass (`plan.facts`, `plan.selection`: `facts.majors`, the
 * same counts, or where no one knows them yet the most they can be, `atMost`,
 * whose memory is said as a bound). `unknownGenesAs`: the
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
    const read = majors === null ? facts.majors : majorsOf(rows, majors.majorEntries, majors.geneMost);
    const cut = passCutOf({ orientation, rows, genes: majors?.genes ?? facts.selected, majors: read, entries: (majors ?? facts).entries, genesWithEntries, fractional: facts.corrected === true });
    out[key] = Object.freeze({
      cut, reads: readsEveryGene(plan, genes) ? matrix : key, held: packedAs(cut.integers, facts), atMost: read.majorEntries === null, rows, permuted: (majors ?? facts).permuted === true, storeKey: majors?.storeKey ?? facts.storeKey ?? 'stored', facts,
      genes: genes === null ? null : plan.selected?.[genes] ?? null,
      readMs: (t, atMost = false, runBytes) => traversalMs(facts, t, plan.remake === true, atMost, runBytes),
    });
  }
  return out;
}

/**
 * What the reader holds of a pass it holds packed (`numerics/pass/packed.js`),
 * by its cut: what a run that held it whole found it takes, cut in the same
 * blocks (`packed`, the reader's facts'), else the most it can; and whether
 * a reading after the first downloads the pass again (`cost`).
 *
 * @returns {import('./chain.js').Pass['held']}
 */
function packedAs({ orientation, rows, genes, blocks, entries, entriesMost }, { packed = null, cost }) {
  const fetches = cost.repeats === 'fetch' && cost.fetchBytes > 0 && !((cost.inMemory ?? null) !== null && staysInMemory(cost.fetchBytes));
  if (packed?.blocks === blocks) return Object.freeze({ entries, packedBytes: packed.bytes, exact: true, fetches });
  const [majors, minors] = orientation === BY_GENES ? [genes, rows] : [rows, genes];
  return Object.freeze({ entries, packedBytes: packedMostBytes({ blocks, majors, entries: entriesMost, minors }), exact: false, fetches });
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
function unknownPassPace(plan, runBytes) {
  if (matrixRoleOf(plan) === null) return false;
  for (const { genes, matrix } of passGenesOf(plan).values()) {
    const facts = factsOfPass(plan, genes, matrix);
    const first = traversalCost(facts, 0, plan.remake === true, runBytes);
    if (first.requests > 0 && first.readNs === null && (facts.link?.passRequestMs ?? null) === null) return true;
  }
  return false;
}

/**
 * The plans of a run that compute, as one chain holds them: those
 * `computes` keeps, in order, each feed from a kept plan naming that plan's
 * place among them, and a feed from a plan left out dropped (what that plan
 * makes is read where it is: shown, or kept in this browser). The one rule
 * a run's forecast (`run.js`), a making's chain and a price's chains
 * (`runChainsOf`) take their computing plans by: a feed names a plan by its
 * index, so a list with plans left out is re-based or it links the wrong one.
 *
 * @template {{feeds: Record<string, {method: number}>}} P
 * @param {ReadonlyArray<P>} plans - A feed names an earlier one by its index
 * @param {(plan: P, at: number) => boolean} computes
 * @returns {{plans: P[], at: number[]}} `at`: by kept plan, its index in `plans`
 */
export function computingPlans(plans, computes) {
  const at = [];
  plans.forEach((plan, index) => {
    if (computes(plan, index)) at.push(index);
  });
  const position = new Map(at.map((index, place) => [index, place]));
  const rebased = feeds => Object.fromEntries(Object.entries(feeds).filter(([, feed]) => position.has(feed.method)).map(([role, feed]) => [role, { ...feed, method: position.get(feed.method) }]));
  return { plans: at.map(index => ({ ...plans[index], feeds: rebased(plans[index].feeds) })), at };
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
 * again, sized, and opens a chain from it: a run sizes it once), before one
 * that reads a library file this browser does not hold (`laid` null: its turn
 * downloads it, and knows its genes then), and after
 * one whose chain is in two parts (it opens a chain of its own for its
 * second). The plans from there on wait for a chain of their own (`later`),
 * a feed from a plan before it read from the store instead. One of them that
 * was not sized for such a feed (`ownTurn`) is sized only at its own turn, so
 * it opens a chain and never joins one, though the feed is gone.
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
  const notHere = plan => Object.values(plan.inputs).some(input => input.laid === null);
  const waits = plan => unsized(plan) || storedFed(plan) || plan.ownTurn === true;
  const cut = plans.findIndex((plan, at) => at > 0 && (passFed(plan) || waits(plan) || notSized(plan) || notHere(plan) || parted(plans[at - 1])));
  if (cut < 0) return { now: plans, later: [] };
  return {
    now: plans.slice(0, cut),
    later: plans.slice(cut).map(plan => ({
      ...plan,
      ownTurn: waits(plan),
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

/**
 * One plan as `runChain` takes it: its links, the passes its streams read, and the id of the result it makes (none
 * for a search, which makes none, or a ladder, whose `id` is null).
 */
const runMethodOf = plan => ({
  ...sweptPlan(plan), reuse: plan.reuse, feeds: linkedFeeds(plan.feeds), passes: plan.reuse ? {} : passesOf(plan),
  recipe: plan.search == null ? plan.id ?? null : null,
});

/**
 * By output role and part, the elements each part of an output of plan
 * `at` holds at most and the bytes of one (`length`, `bytes`), as its
 * programs declare them on the chain of the
 * plans up to it (`runChain`, the engine's `planChain`): what a plan that
 * reads it stored is priced by before it is made. Null for a plan that
 * computes nothing.
 *
 * @param {import('./resolve.js').MethodPlan[]} plans
 * @param {number} at
 * @returns {Record<string, Record<string, {length: number, bytes: number}>>|null}
 */
function declaredOutputs(plans, at) {
  if (plans[at].reuse || plans[at].kept === true) return null;
  const chain = runChain(plans.slice(0, at + 1).map(runMethodOf));
  const planned = stepsPlanned(chain.steps, { transport: chainTransport(), workers: 1 });
  return Object.fromEntries(Object.entries(chain.methods[at].gives).map(([role, { step, parts }]) => [
    role, Object.fromEntries(Object.entries(parts).map(([part, output]) => {
      const { length, Type } = planned[step].specs[output];
      return [part, { length, bytes: Type.BYTES_PER_ELEMENT }];
    })),
  ]));
}

/**
 * The most the reader holds while it hands plan `plan` a graph an earlier
 * plan of the run makes, read stored (`fill-held.js` `graphFillMostBytes`,
 * the rule the reader sizes a stored graph's read by): of the entries and
 * the element types its maker's rows declare (`declared`, its parts), stored
 * as the computed store keeps what a kernel gives, on the maker's cells; on
 * the plan's own cells it is read at its rows, on others gathered and placed.
 *
 * @param {import('./resolve.js').MethodPlan} plan
 * @param {string} role - Its input that reads the graph
 * @param {import('./resolve.js').MethodPlan} maker
 * @param {Record<string, {length: number, bytes: number}>} declared - By part
 */
function storedGraphReadBytes(plan, role, maker, declared) {
  const own = maker.scope.digest === plan.scope.digest;
  const { indices, data } = declared;
  return graphFillMostBytes({
    stored: { lines: maker.scope.n, dense: false, indexBytes: indices.bytes, valueBytes: data.bytes, decodedValueBytes: data.bytes },
    cells: plan.scope.n,
    entries: indices.length,
    rowsBytes: own ? 0 : graphRowsMostBytes(plan.scope.n),
    relabel: own ? null : { lines: maker.scope.n, cells: plan.scope.datasetCells },
    // Its reads as far ahead as its plan judged the link, as the run's fill reads it (`resolve.js` `graphReadAheadOf`).
    inFlightEntries: plan.inputs[role].readAhead,
    directed: plan.inputs[role].directed === true,
    float32: data.bytes === Float32Array.BYTES_PER_ELEMENT,
  });
}

/**
 * `plans` with each feed a plan reads from a plan of an earlier chain of the
 * run (`chains`, `runChainsOf`) read stored, as the run reads it: the
 * chain it opens later is handed what the earlier one stored, a fill of the
 * reader (`run.js` `openEngine`), which the price holds beside that chain
 * and times as it times any fill (`boundedPlans` sizes it from its maker).
 *
 * @param {import('./resolve.js').MethodPlan[]} plans
 * @param {number[][]} chains
 * @returns {import('./resolve.js').MethodPlan[]}
 */
function readAcrossChains(plans, chains) {
  const chainOfPlan = new Map(chains.flatMap((held, at) => held.map(k => [k, at])));
  return plans.map((plan, k) => {
    const own = chainOfPlan.get(k);
    if (own === undefined || own === 0) return plan;
    const across = Object.entries(plan.feeds).filter(([, feed]) => feed.stored !== true && (chainOfPlan.get(feed.method) ?? own) < own);
    if (across.length === 0) return plan;
    return { ...plan, feeds: { ...plan.feeds, ...Object.fromEntries(across.map(([role, feed]) => [role, { ...feed, stored: true }])) } };
  });
}

/**
 * `plans` with what each reads stored of an earlier plan's result sized at
 * most, before it is made (`resolve.js`: a graph read stored names no
 * entries, a graph of groups read as parts no size): a graph by the entries
 * its maker's rows declare (`indices`), and what the reader holds to read it
 * (`checkBytes`, `storedGraphReadBytes`); a graph of groups by what its
 * record's reader says of the parts its maker declares (`sizeMost`). The
 * run sizes each once its maker has landed (`run.js`).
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
    let { checkBytes } = plan;
    for (const [role, feed] of stored) {
      const declared = declaredOutputs(bounded, feed.method);
      if (declared === null) continue;
      const lengths = parts => Object.fromEntries(Object.entries(parts).map(([part, { length }]) => [part, length]));
      const kind = inputOfRole(plan.method, role)?.kind;
      if (kind === 'graph') {
        shape.entriesMost = declared[feed.output].indices.length;
        checkBytes += storedGraphReadBytes(plan, role, bounded[feed.method], declared[feed.output]);
      }
      const abstractions = shape.result?.abstractions;
      if (kind === 'result' && abstractions !== undefined) {
        shape.result = {
          ...shape.result,
          abstractions: Object.fromEntries(Object.entries(abstractions).map(([of, size]) => (
            [of, size ?? resultPartsRecord(plan.method, role, of).sizeMost(lengths(declared[of]))]
          ))),
        };
      }
    }
    bounded.push({ ...plan, shape, checkBytes });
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
 * landed, at their most (`posted`, the engine's `postedBytes`).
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
    // A library file's arrays are laid over the genes by the plan.
    case 'library': return false;
    case 'result': return input.keys?.[fill.part] !== undefined || (input.abstraction !== undefined && partOfResult(plan.method, fill.role, fill.part) !== null);
    default: return true;
  }
}

/**
 * The output of the result an input of `method` reads that a step reads as
 * parts (`structures.js` `Structure.parts`: a graph of groups), one of
 * which is `part`, with the slot that part is read from and its record's
 * reader (`outputPart`); null where the part is none of a structure read
 * as parts.
 *
 * @param {{id: string, inputs: ReadonlyArray<{role: string, of: string|null}>}} method - The method that reads it
 * @param {string} role - Its input's role
 * @param {string} part
 * @returns {ReturnType<typeof outputPart>}
 */
export function partOfResult(method, role, part) {
  const of = method.inputs.find(input => input.role === role)?.of;
  return of === null || of === undefined ? null : outputPart(methodOf(of).superset, part);
}

/**
 * What this page hands over itself (`own-fields.js` `OwnRead`, `OwnRows`): of
 * an input, the field of the person's own it is, a gene's values as shown,
 * or what a result mounted no more keeps (`rowsOwn`: an embedding's rows, or
 * the fates that weigh a pseudotime's lineages); or, of a result read as
 * parts by such labels (a graph of groups), each cell's group; null where the
 * reader hands the fill over.
 *
 * @param {{id: string, inputs: ReadonlyArray<{role: string, of: string|null}>}} method - The method that reads it
 * @param {Object} input - The plan's
 * @param {{role: string, part: string}} fill
 * @returns {import('./own-fields.js').OwnRead|import('./own-fields.js').OwnRows|null}
 */
export function ownOfFill(method, input, { role, part }) {
  if (input.rowsOwn !== undefined && (input.own === undefined || part === 'weights')) return input.rowsOwn;
  if (input.groupsOwn === undefined) return input.own ?? input.shown ?? null;
  const read = partOfResult(method, role, part);
  return read?.slot === 'obs' ? input.groupsOwn[read.role] ?? null : null;
}

/** Where a fill's values are from (`recipe.js` `INPUT_FORMS`): its input, or the field of the person's own it hands over (`ownOfFill`). */
export function fillFrom(method, input, fill) {
  const own = ownOfFill(method, input, fill);
  return own === null ? input.from : { own: own.digest };
}

/**
 * The reader of the record of the output `output` of the result an input
 * of `method` reads, where a step reads that output as parts
 * (`structures.js` `partsRecordOf`); null where it does not.
 *
 * @param {{inputs: ReadonlyArray<{role: string, of: string|null}>}} method - The method that reads it
 * @param {string} role - Its input's role
 * @param {string} output - The role of the output read
 */
export function resultPartsRecord(method, role, output) {
  const of = method.inputs.find(input => input.role === role)?.of;
  return of === null || of === undefined ? null : partsRecordOf(methodOf(of).superset.find(each => each.role === output)?.structure);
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
  const kind = inputOfRole(method, role)?.kind;
  return (INPUT_KINDS[kind]?.slot === 'obsm' && !DECOMPOSITION_PARTS.includes(part)) || (kind === 'pseudotime' && part === 'weights') || (kind === 'result' && resultPartSlot(method, role, part) === 'obsm');
}

/** The kind of the input a fill of `plan` hands over. */
const kindOf = (plan, fill) => inputOfRole(plan.method, fill.role)?.kind;

/**
 * What is held at most while one input of `plan` is filled: by the reader
 * (`fill-held.js`), handing over `handedBytes` in `length` elements, as
 * the parts of a fill (`fillHeldBytes`' parts): a gene axis's column
 * (flags, the bits of its families) read whole and handed over, one `u8` a
 * gene; a pass's order, made from its pass rows (`matrix-pass.js`
 * `fillPassOrder`); and an element of the cells (a latent space, a
 * labeling's codes, a result's column, the totals a pass normalises by)
 * read in slabs at the scope's rows, at the most a fill of its size can
 * hold (`fillPartsMost`): on its result's own rows or looked up. The labels
 * of a field of the person's own are laid out whole by this page (`own-fields.js`),
 * and the reader holds nothing. `rows` is
 * the scope's rows it reads at, which the fills of one scope share
 * (`scopeRowsOf`).
 */
function fillPartsOf(plan, fill, kind, handedBytes, length) {
  // An input of the reference is read on the reference's cells, at the rows its file stores.
  const scope = cellsOfInput(plan, fill.role);
  const cells = scope.n;
  // A gene axis's column, and an uns array of a result (its eigenvalues), are read whole: they hold no cells.
  const whole = INPUT_KINDS[kind].slot === 'var' || (kind === 'result' && resultPartSlot(plan.method, fill.role, fill.part) === 'uns');
  if (whole || ownOfFill(plan.method, plan.inputs[fill.role], fill) !== null) return { whole: handedBytes, handed: { rows: length, rowBytes: handedBytes / Math.max(1, length) } };
  const rowBytes = handedBytes / Math.max(1, cells);
  if (kind === 'expression' && fill.part === 'order') {
    return { own: passRowsMostBytes(cells, { modality: plan.modality !== null }), rows: scopeRowsMostBytes(cells), handed: { rows: cells, rowBytes } };
  }
  const input = plan.inputs[fill.role];
  const fromResult = 'result' in input.from;
  // A field that groups the cells (`INPUT_KINDS`: a labeling, a root's, terminal states') is read as its codes, and so
  // is each cell's group, a part read from obs of an element read as parts.
  const codes = INPUT_KINDS[kind].groups || (kind === 'result' && partOfResult(plan.method, fill.role, fill.part)?.slot === 'obs');
  const rows = readsObsmRows(plan.method, fill);
  const { rows: scopeRows, ...parts } = fillPartsMost({
    cells, storedRows: scope.datasetCells,
    columns: length / Math.max(1, cells), rowBytes,
    // A labeling, and the field of a cell, are read as codes; an array of rows as its numbers; any other column of
    // the cells as its values, numbers that a nullable column's mask goes with.
    numbers: !codes, mask: !codes && !rows, ownRows: fromResult && input.ownRows === true, fromResult,
    // A share of a file's element reads the stretches that hold its rows, as the reader said them.
    kept: plan.keptReads?.[fill.role] ?? null,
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
 * By step of a plan's own (`chain.js` `MethodSteps`) among `planned`, what
 * the reader holds at most while it hands the step its inputs, all of them together: a
 * stream as it fills one (`readerBytes`), a graph as the reader said a
 * fill of it holds at its peak (`plan.checkBytes`: once a step, for its
 * parts are one read), any other input as a fill of its size holds at most
 * (`fillPartsOf`); and the scope's rows its fills read at, once for each
 * fills that share them (`scopeRowsOf`), at the most they hold.
 *
 * @param {import('./resolve.js').MethodPlan} plan
 * @param {import('./chain.js').MethodSteps} own
 * @param {ReturnType<typeof chainOf>} chain
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepPlan>} planned - Steps of the chain, as planned
 * @param {number} from - The step of the chain the first of them is
 * @param {number} decodeWorkers
 * @returns {Map<number, number>}
 */
function fillsHeldOf(plan, own, chain, planned, from, decodeWorkers) {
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
    const step = planned[fill.step - from];
    if (step === undefined) continue;
    if (fill.pass !== undefined && fill.part !== 'order') {
      const scope = cellsOfInput(plan, fill.role);
      add(fill.step, readerBytes(plan, own.passes[fill.pass], decodeWorkers, step.postedBytes[fill.input] ?? 0));
      // A pass reads its matrix's stored rows: the reference's, for a matrix of the reference.
      share(fill.step, plan.inputs[fill.role]?.source === 'reference' ? 'reference' : 'stored', scopeRowsMostBytes(scope.n));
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
    const { rows = 0, own: rowsOwn = 0, ...parts } = fillPartsOf(plan, fill, kind, step.specs[fill.input]?.bytes ?? 0, length);
    add(fill.step, fillHeldBytes({ ...parts, rows: rowsOwn }));
    if (rows > 0) share(fill.step, scopeRowsOf(plan, fill), rows);
  }
  for (const [at, rows] of shared) for (const bytes of rows.values()) add(at, bytes);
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
    const kind = fillKindOf(kindOf(plan, fill), fill.part, fillFrom(plan.method, plan.inputs[fill.role], fill));
    kinds.set(kind, (kinds.get(kind) ?? 0) + (chain.steps[fill.step].inputLengths?.[fill.input] ?? 0));
  }
  for (const kinds of read.values()) for (const [kind, elements] of kinds) ms += fillMs(kind, elements);
  return ms + storeMs(plan.outputs.length, givenBytes(own, engine));
}

/** The bytes of the arrays a plan's kernel gives, at their declared lengths: what storing its result writes. */
function givenBytes(own, engine) {
  let bytes = 0;
  for (const { step, parts } of Object.values(own.gives)) {
    for (const output of Object.values(parts)) bytes += engine.steps[step].outputBytes[output] ?? 0;
  }
  return bytes;
}

/**
 * @template T
 * @typedef {import('../analysis/shared/concurrency-utils.js').Steps<T>} Steps
 */

/**
 * The price of a run's plans.
 *
 * @param {import('./resolve.js').MethodPlan[]} plans - The run, the method asked for last
 * @param {{ownBytes?: number, whole?: boolean, fitOnly?: boolean}} [options] - `ownBytes`: what of the working set is the run's own now
 *   (its chain, open: `kernel-run.js` `priceChainSteps`); `whole`: whether the plan of the dataset's every cell may bound
 *   theirs (`wholeOf`; false: it is known to fit on no number of workers, and bounds none); `fitOnly`: asked only
 *   whether the run fits, not how soon it is over (`kernel-run.js` `priceChainSteps`)
 * @returns {Steps<{chain: ReturnType<typeof chainOf>, engine: import('../worker-pool/kernel-run.js').ChainPrice|null, methodMs: Array<number|null>, ms: number|null}>}
 *   `methodMs`: by plan, its programs' time with what the
 *   reader takes to hand it its inputs, storing its result and landing it (`besideMs`), what its action spends of
 *   its own (`actionMs`) and its kernel's sizing (`sizingMs`; null: a program has no rate yet)
 */
function* pricePlans(plans, { ownBytes = 0, whole = true, fitOnly = false } = {}) {
  const chains = runChainsOf(plans);
  const bounded = boundedPlans(readAcrossChains(plans, chains));
  const chain = runChain(bounded.map(runMethodOf));
  const action = plans.map(plan => actionMs(actionKindOf(plan)));
  const reopened = reopenedBy(bounded, chains);
  // The method asked is sized twice where what it needs first is made: before that, to refuse what its sizes cannot
  // run, and at its turn (`run.js` `requires`).
  const needsFirst = plans.slice(0, -1).some(plan => !plan.reuse);
  const sized = plans.map((plan, at) => (plan.reuse || plan.kept === true ? 0 : (at === plans.length - 1 && needsFirst ? 2 : 1) * sizingMs(plan)));
  // A start of the pool's workers under way goes on while the run's first action makes its way to its chain, its
  // sizing among it: the run waits for what is left of it then, not for both.
  const first = plans.findIndex(plan => !plan.reuse && plan.kept !== true);
  const opensAfterMs = first < 0 ? 0 : action[first].beforeChainMs + sized[first];
  const priced = chain.steps.length === 0 ? null : yield* chainsPriced(chain, chains, { ownBytes, opensAfterMs, fitOnly, fills: fillsBeside(bounded, chain), whole: whole ? wholeOf(plans, chains) : null });
  // A pass cut at the most its majors can be holds at most what its price says (`passesOf`), and so does one held packed
  // that no run has packed yet.
  const atMost = chain.methods.some(method => !method.reuse && Object.values(method.passes ?? {}).some(pass => pass.atMost));
  const engine = priced === null ? null : { ...priced, bounded: priced.bounded || priced.passesAtMost || atMost };
  const methodMs = plans.map((plan, at) => {
    // A result the state shows, or one kept in this browser that its turn finds, is not computed.
    if (plan.reuse || plan.kept === true) return 0;
    let ms = 0;
    for (const step of chain.methods[at].steps) {
      const priced = engine.steps[step].ms;
      if (priced === null) return null;
      ms += priced;
    }
    return ms + besideMs(bounded[at], chain.methods[at], chain, engine) + action[at].ms + sized[at] + reopened[at] * reopenMs();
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
 * @param {import('./resolve.js').MethodPlan[]} plans - The run's plans
 * @returns {number[][]}
 */
function runChainsOf(plans) {
  const computing = computingPlans(plans, plan => !plan.reuse && plan.kept !== true);
  let chain = computing.plans.map((plan, index) => ({ ...plan, runAt: computing.at[index] }));
  const chains = [];
  while (chain.length > 0) {
    const forecast = chain.map((plan, at) => (at > 0 && plan.method.kernel.sizedBy !== undefined ? { ...plan, shape: { ...plan.shape, sized: null } } : plan));
    const { now, later } = chainSplit(forecast);
    chains.push(now.map(plan => plan.runAt));
    chain = later.map((plan, at) => ({ ...chain[now.length + at], feeds: plan.feeds, ownTurn: plan.ownTurn }));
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
 * chains (`runChainsOf`), and the second part of a method in two parts
 * (`secondPartOf`, `run.js` `openSecondPart`), planned on its own against the
 * room, on the workers the room allows it beside what the reader holds
 * (`kernel-run.js` `planFor`: handed over, every
 * worker holds an arena of its own, so a chain of small buffers before or after
 * one of large ones runs on more workers than the two would together). One
 * price of them: their steps as the run's chain's, their times added, their
 * most of each.
 *
 * @param {ReturnType<typeof chainOf>} chain
 * @param {number[][]} chains - Its chains (`runChainsOf`)
 * @param {{ownBytes: number, opensAfterMs: number, fitOnly: boolean, fills: ReturnType<typeof fillsBeside>, whole: ReturnType<typeof wholeOf>}} options -
 *   `fills`: what the reader holds beside its steps; `whole`: the same of the dataset's every cell, which bounds it
 * @returns {Steps<import('../worker-pool/kernel-run.js').ChainPrice>}
 */
function* chainsPriced(chain, chains, { ownBytes, opensAfterMs, fitOnly, fills, whole }) {
  const starts = [0, ...chains.slice(1).map(held => chain.methods[held[0]].steps[0]), chain.steps.length];
  const opened = [];
  for (let k = 0; k + 1 < starts.length; k++) {
    const [from, to] = [starts[k], starts[k + 1]];
    // A method in two parts is the last of the chain it runs on (`chainSplit`).
    const parted = chain.methods.findIndex(method => !method.reuse && method.part !== null && method.part > from && method.part < to);
    const end = parted < 0 ? to : /** @type {number} */ (chain.methods[parted].part);
    const stepsOf = steps => (from === 0 && end === steps.length ? steps : stepsFrom(steps, from, end));
    opened.push({ from, steps: stepsOf(chain.steps), beside: fills(from), whole: whole === null ? null : stepsOf(whole.chain.steps), wholeBeside: whole?.fills(from) ?? null });
    if (parted < 0) continue;
    // As the run opens it (`run.js` `openSecondPart`): bounded by the whole's at what the first part made, or as its
    // kernel lays it out, at the most or at the least.
    const second = secondPartOf(chain, parted, whole);
    const { least } = /** @type {import('./chain.js').MethodSteps} */ (chain.methods[parted]).second ?? { least: false };
    opened.push({ from: end, steps: second.steps, beside: fills(end), bounded: !second.made && !least, atLeast: !second.made && least, ...second.bound });
  }
  const each = [];
  for (const priced of yield* priceChainSteps(opened, { ownBytes, opensAfterMs, fitOnly })) {
    // A later chain waits for its gang's workers to start again, which is priced apart (`reopenMs`).
    const less = ms => (ms === null ? null : ms - priced.startMs);
    each.push(each.length === 0 || priced.startMs === 0
      ? priced
      : { ...priced, ms: less(priced.ms), usualMs: less(priced.usualMs), startMs: 0, steps: priced.steps.map((step, k) => (k === 0 ? { ...step, ms: less(step.ms), usualMs: less(step.usualMs) } : step)) });
  }
  const most = key => Math.max(...each.map(price => price[key]));
  return {
    ...each[0],
    ms: each.some(price => price.ms === null) ? null : each.reduce((sum, price) => sum + price.ms, 0),
    peakBytes: most('peakBytes'),
    mostBytes: most('mostBytes'),
    bounded: each.some(price => price.bounded),
    atLeast: each.some(price => price.atLeast),
    workers: most('workers'),
    memoryBits: /** @type {32|64} */ (most('memoryBits')),
    estimated: each.some(price => price.estimated),
    upTo: each.some(price => price.upTo),
    usualMs: usualOf(each),
    limit: each.find(price => price.limit !== null)?.limit ?? null,
    residentBytes: most('residentBytes'),
    passesAtMost: each.some(price => price.passesAtMost),
    outputStreams: each.flatMap((price, k) => price.outputStreams.map(stream => ({ ...stream, step: stream.step + opened[k].from }))),
    spilledBytes: most('spilledBytes'),
    steps: each.flatMap(price => price.steps),
  };
}

/**
 * The reader's facts of a matrix as a pass over `cells` rows would have them, fewer or more than its own: its entries
 * by their share (its cost, `costOf`), its majors as such a share holds them (`numerics/pass/majors.js` `majorsAt`; more
 * cells than its own are the matrix's every cell's: `everyMajors`).
 */
function factsAt(facts, cells) {
  const share = facts.rows === 0 ? 0 : cells / facts.rows;
  const majors = majorsAt(cells > facts.rows ? facts.everyMajors : facts.majors, cells, facts.orientation === 'genes' ? BY_GENES : BY_CELLS);
  return { ...facts, rows: cells, entries: Math.ceil(facts.entries * share), entriesExact: false, majors };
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
 * @returns {Promise<number|null>} Milliseconds
 */
export async function remakeMsOf(plans, at, { ownBytes = 0 } = {}) {
  if (matrixRoleOf(plans[at]) === null) return null;
  const priced = await finishStepsInSlices(pricePlans(plans.map((plan, k) => (k === at ? { ...plan, remake: true } : plan)), { ownBytes }));
  return priced.methodMs[at];
}

/**
 * `plans` as they would be on `cells` cells, fewer or more than their own: every size scaled, every rule asked again,
 * and none the result its own cells make (`id`: what a run of that result did says nothing of another's). What a plan
 * read of its cells (`shape.sized`) is still of those, `sizedCells` of them, so its chain is handed none of their
 * values (`chain.js` `givenAt`).
 */
function plansAt(plans, cells) {
  const all = plans[plans.length - 1].shape.cells;
  return plans.map(plan => {
    // What a run makes on the reference is of the reference's cells, whatever share of the dataset open it runs on.
    if (plan.source === 'reference') return plan;
    const shape = {
      ...plan.shape,
      cells: Math.max(1, Math.round((plan.shape.cells * cells) / all)),
      sizedCells: plan.shape.cells,
      ...(plan.shape.entriesMost === undefined ? {} : { entriesMost: Math.ceil((plan.shape.entriesMost * cells) / all) }),
    };
    if (matrixRoleOf(plan) === null) return { ...plan, id: null, shape, resolved: plan.params === null ? plan.resolved : plan.method.kernel.resolve(plan.params, shape) };
    /** One matrix's facts, and its selection's, at that many cells. */
    const matrixAt = ({ facts, selection }) => ({
      facts: factsAt(facts, shape.cells),
      selection: selection === null || selection === undefined ? selection : { ...selection, facts: factsAt(selection.facts, shape.cells) },
    });
    const { facts, selection } = matrixAt(plan);
    shape.expression = { ...plan.shape.expression, entries: facts.entries };
    let beside = null;
    if (plan.beside !== undefined) {
      beside = Object.fromEntries(Object.entries(plan.beside).map(([role, matrix]) => [role, { ...matrix, ...matrixAt(matrix) }]));
      shape.beside = Object.fromEntries(Object.entries(plan.shape.beside).map(([role, of]) => [role, { ...of, entries: beside[role].facts.entries }]));
    }
    return { ...plan, id: null, shape, facts, selection, ...(beside === null ? {} : { beside }), majors: null, resolved: plan.params === null ? plan.resolved : plan.method.kernel.resolve(plan.params, shape) };
  });
}

/**
 * The chain of a run's plans as it would be on every cell of the dataset
 * (`plansAt` at the scope's `datasetCells`), with what the reader holds
 * beside its steps (`fillsBeside`), or null where the plans are of every
 * cell already: the largest share of the cells, whose plan bounds the
 * plan of each share where it fits the room (`kernel-run.js` `planFor`), so a
 * smaller share never holds more than a larger one. The price and the run
 * ask it alike.
 *
 * @param {import('./resolve.js').MethodPlan[]} plans
 * @param {number[][]} [chains] - The chains the run opens of them (`runChainsOf`; one of them all unless said)
 * @returns {{chain: ReturnType<typeof chainOf>, fills: ReturnType<typeof fillsBeside>}|null}
 */
export function wholeOf(plans, chains = [plans.map((_, at) => at)]) {
  const last = plans[plans.length - 1];
  if (last.shape.cells >= last.scope.datasetCells) return null;
  const every = plansAt(plans, last.scope.datasetCells);
  return { chain: chainOf(every), fills: fillsOf(readAcrossChains(every, chains)) };
}

/**
 * What the reader holds beside the steps of the chain of `plans`
 * (`fillsBeside`), each plan's reads of what an earlier one stores at the
 * most they can be (`boundedPlans`), as its price counts them.
 *
 * @param {import('./resolve.js').MethodPlan[]} plans
 */
export function fillsOf(plans) {
  const bounded = boundedPlans(plans);
  return fillsBeside(bounded, runChain(bounded.map(runMethodOf)));
}

/**
 * Why a run may not finish here: a memory this browser cannot make (the
 * engine's `memory64`), or more held at its peak than the room (`mostBytes`,
 * its chain's arena and the reader's fills beside it: the one peak its price
 * says, so a run is said to fit only where what its price says it holds
 * does), its words naming that peak, as the bound it is (`boundsOf`); null
 * where it fits.
 *
 * @param {import('../worker-pool/kernel-run.js').ChainPrice|null} engine
 * @param {{bounded: boolean, atLeast: boolean}} [bounds]
 * @returns {{what: 'memory64'|'memory', words: string}|null}
 */
function limitOf(engine, bounds = { bounded: false, atLeast: false }) {
  if (engine === null) return null;
  if (engine.limit?.what === 'memory64') return engine.limit;
  const peakBytes = engine.mostBytes;
  if (peakBytes <= engine.roomBytes) return engine.limit;
  return { what: 'memory', words: `This ${neededWords(bounds)} ${formatBytes(peakBytes)} of memory at its peak, and this page may use ${formatBytes(engine.roomBytes)} more.` };
}

/**
 * What the time and the bytes of a price are of, where its run decides: the
 * most it takes (`bounded`), of a method whose second part is planned at the
 * most it can be, or whose library file is not here yet, planned at the most
 * the library's list says of it; or the least (`atLeast`), of a method whose
 * second part is laid out at that (`chain.js` `second.least`). Of both, one
 * for each part, it is neither: said as an estimate, "about".
 *
 * @param {import('../worker-pool/kernel-run.js').ChainPrice|null} engine
 * @param {ReadonlyArray<Object>} downloads - The library files the run downloads first
 * @returns {{bounded: boolean, atLeast: boolean}}
 */
function boundsOf(engine, downloads) {
  return { bounded: (engine?.bounded ?? false) || downloads.length > 0, atLeast: engine?.atLeast ?? false };
}

/**
 * The most cells of the scope a run with a limit would fit at, with its
 * price there; null when it fits at none, or where its price there is no
 * less than the run's (`ms`): fewer cells are offered to fit, never at more
 * time. A run with a limit fits on no
 * number of workers, and neither does the dataset's every cell, whose plan
 * then bounds none of them (`wholeOf`).
 *
 * @param {import('./resolve.js').MethodPlan[]} plans
 * @param {number|null} ms - The run's own time
 * @returns {Steps<RunPrice['smaller']>}
 */
function* smallerOf(plans, ms) {
  const fits = function* (cells) {
    try {
      return limitOf((yield* pricePlans(plansAt(plans, cells), { whole: false, fitOnly: true })).engine) === null;
    } catch {
      // A size its programs refuse (fewer cells than neighbors) is no size it fits at.
      return false;
    }
  };
  let low = 0;
  let high = plans[plans.length - 1].scope.n;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (yield* fits(middle)) low = middle;
    else high = middle;
  }
  if (low === 0) return null;
  const priced = yield* pricePlans(plansAt(plans, low), { whole: false });
  if (priced.ms !== null && ms !== null && priced.ms >= ms) return null;
  return { cells: low, ms: priced.ms, upTo: priced.engine?.upTo ?? false, usualMs: usualMsOf(priced), peakBytes: priced.engine?.mostBytes ?? 0 };
}

/** What most runs of a priced chain take (`kernel-run.js` `ChainPrice.usualMs`) with what is beside its kernels, or null. */
const usualMsOf = ({ engine, ms }) => (engine === null || engine.usualMs === null || ms === null ? null : ms - (engine.ms - engine.usualMs));

/**
 * Why a time is known at its most alone, in words: what only the run shows
 * (`methods/define-method.js` `mostWhy`), of each step whose time is.
 *
 * @param {ReadonlyArray<string|null>} reasons
 * @returns {string|null} Null where none is
 */
function mostWhyOf(reasons) {
  const said = [...new Set(reasons.filter(reason => reason !== null))];
  return said.length === 0 ? null : `${said.join(' and ')} ${said.length === 1 ? 'shows' : 'show'} only as it runs`;
}

const timesOf = count => (count === 1 ? 'once' : count === 2 ? 'twice' : formatCountOf(count, 'time'));

/**
 * How a run that traverses the matrix more than once reads it, in words:
 * once, holding what it read (and how much), on every traversal, or the
 * fewest times a run of it reads it to the most (`fewestMatrixReads`), where
 * the run decides which; null for a run that traverses it once or not at all.
 */
function readingWords(price) {
  if (price.passes <= 1) return null;
  const everyTime = price.matrixReads === price.passes;
  // Of a matrix the room does not hold whole, the rest is read on every traversal.
  const holding = price.residentBytes === 0 ? '' : `, holding ${bytesOfWords(price)}${formatBytes(price.residentBytes)}${everyTime ? ' of it' : ''}`;
  // A traversal made only where an earlier one found what it needs (seurat_v3's second, where a pair passed its clip),
  // or a part planned at its most whose run may hold what it reads (Doublets' second, `kernel-run.js` `ceilingPlan`).
  const times = price.fewestMatrixReads < price.matrixReads
    ? `${formatCount(price.fewestMatrixReads)} to ${formatCountOf(price.matrixReads, 'time')}`
    // A run whose library file is not here yet is laid out at the most the library's list says of it.
    : `${price.downloads.length > 0 && everyTime ? 'up to ' : ''}${timesOf(price.matrixReads)}`;
  return `reads the matrix ${times}${holding}`;
}

/**
 * What an input of a plan reads, in the words of its kind (`INPUT_KINDS`),
 * as the status line names it: an element by its key, a matrix as Data
 * mapping names it, every gene; null for what names nothing to read (no
 * labeling: every cell together; the gene families, which a matrix's
 * genes are read for; a library file, whose control says it).
 *
 * @param {string} kind
 * @param {{slot: string, key: string|null, modality: string|null}} input
 * @returns {string|null}
 */
function readWords(kind, input) {
  if (kind === 'expression') return expressionMatrixName(matrixValue(/** @type {any} */ (input)));
  if (kind === 'families' || kind === 'library') return null;
  if (input.key === null) return kind === 'genes' ? genesWords(/** @type {any} */ (input)) : null;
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
 * The one line a price is said in (the form's status line); `spilledBytes`: what the chain keeps aside in this
 * browser's storage.
 */
function wordsOf(plans, price, { spilledBytes }) {
  const asked = plans[plans.length - 1];
  const first = plans.slice(0, -1).filter(plan => !plan.reuse && plan.kept !== true);
  const parts = [];
  const stale = first.filter(plan => plan.why === 'out of date');
  const needed = first.filter(plan => plan.why === 'needs');
  const others = first.filter(plan => plan.why === 'other cells');
  if (stale.length > 0) parts.push(`${stale.map(plan => plan.method.title).join(' and ')} ${stale.length === 1 ? 'is' : 'are'} out of date`, `${stale.length === 1 ? 'updates it' : 'updates them'} first`);
  if (needed.length > 0) parts.push(`First ${needed.map(plan => plan.method.title).join(' and ')}`);
  if (others.length > 0) parts.push(`First ${others.map(plan => plan.method.title).join(' and ')} of these cells`);
  // A line that starts with what it reads starts with its name as the data have it (`cell_type`), not capitalized.
  let named = false;
  if (first.length === 0) {
    const read = inputsAt(asked.method, Object.keys(asked.inputs)).find(input => input.option !== null && readWords(input.kind, asked.inputs[input.role]) !== null);
    if (read !== undefined) parts.push(readWords(read.kind, asked.inputs[read.role]));
    named = read !== undefined;
    parts.push(formatCountOf(asked.scope.n, 'cell'));
  }
  const genesHeld = price.geneOverlap === null ? null : genesHeldWords(price.geneOverlap);
  if (genesHeld !== null) parts.push(genesHeld);
  parts.push(timeSaid({ ms: price.ms, upTo: price.upTo, usualMs: price.usualMs, atLeast: isLeast(price), computed: plans.every(plan => plan.reuse || plan.kept === true) }).words);
  const reading = readingWords(price);
  if (reading !== null) parts.push(reading);
  if (price.downloads.length > 0) parts.push(`downloads ${price.downloads.map(({ name, bytes }) => `${name} (${formatBytes(bytes)})`).join(' and ')} first`);
  // An output stream the room does not hold is kept aside in this browser's storage while the run reads it. Planned
  // at a second part's most, it is what the run may keep, at most: the run plans that part at what its first made.
  if (spilledBytes > 0) parts.push(`${price.bounded ? 'may keep up to' : 'keeps'} ${formatBytes(spilledBytes)} aside in this browser's storage while it runs`);
  parts.push(...passedOverWords(price.passedOver, asked.method.id));
  parts.push(...readAsItIs(price).map(({ sentence }) => plainSentence(sentence)));
  if (price.roomBytes > 0 && price.resultBytes >= price.roomBytes * MEMORY_SAID_FROM) parts.push(`writes ${bytesOfWords(price)}${formatBytes(price.resultBytes)}`);
  if (price.roomBytes > 0 && price.peakBytes >= price.roomBytes * MEMORY_SAID_FROM) parts.push(`${bytesOfWords(price)}${formatBytes(price.peakBytes)}${price.resultBytes >= price.roomBytes * MEMORY_SAID_FROM ? ' of memory' : ''}`);
  let line = parts.join(' · ');
  if (!named) line = upperFirst(line);
  return price.limit === null ? line : `${line} · ${price.limit.words}`;
}

/**
 * The second part of method `at` of a run's chain (`chain.js` `partSteps`),
 * as the run opens it and its price plans it, with the plan that bounds it
 * where the run is of a share of the dataset's cells (`bound`, `kernel-run.js`
 * `planFor`'s `whole`): the same part of the dataset's every cell (`whole`,
 * `wholeOf`) made of the same selection, so a share never holds more than
 * the whole would at what its first part chose.
 *
 * - A run (`made`: by output of its first part, the length it was made at,
 *   and each step's outputs, read into the page) makes it of what its first
 *   part made (`secondPartMade`), and the whole's part of the same: its
 *   kernel lays that selection out on every cell (`second.make`), and each
 *   output of the first part it is handed is scaled from the share's
 *   declared length to the whole's (a length that follows the cells grows
 *   with them; one the first part chose, such as the waypoints sampled,
 *   stays). Both are noted for a price of the same result (`notePartMade`).
 * - A price plans both as a run of the same result made them (`made`:
 *   `partMadeOf`), and before one, as its kernel lays it out, each handed
 *   the most each output of its first part can hold, its declared length.
 *
 * @param {ReturnType<typeof chainOf>} chain
 * @param {number} at - A method of it in two parts
 * @param {ReturnType<typeof wholeOf>} whole - The run's plans on every cell of the dataset (null: they are)
 * @param {{length: (from: {step: number, output: string}) => number, outputsOf: (step: number) => Record<string, any>}|null} [made]
 * @returns {ReturnType<typeof partSteps> & {made: boolean, bound: {whole: ReturnType<typeof partSteps>['steps']|null,
 *   wholeBeside: import('../worker-pool/kernel-run.js').FillsBeside|null}}}
 */
export function secondPartOf(chain, at, whole, made = null) {
  const method = chain.methods[at];
  const wholeMethod = whole?.chain.methods[at] ?? null;
  const declared = declaredLengths(chain.steps);
  const wholeDeclared = whole === null ? null : declaredLengths(whole.chain.steps);
  const bound = steps => ({ whole: steps, wholeBeside: steps === null ? null : whole.fills(/** @type {number} */ (wholeMethod.part)) });
  if (made !== null) {
    const part = partSteps(chain.steps, method, made.length, secondPartMade(method, made.outputsOf));
    const scaled = from => (declared(from) === 0 ? wholeDeclared(from) : Math.ceil((made.length(from) * wholeDeclared(from)) / declared(from)));
    const wholeSteps = whole === null ? null : partSteps(whole.chain.steps, wholeMethod, scaled, secondPartMade(wholeMethod, made.outputsOf)).steps;
    notePartMade(part.steps[0].recipe?.id ?? null, part.steps, wholeSteps);
    return { ...part, made: true, bound: bound(wholeSteps) };
  }
  const part = partSteps(chain.steps, method, declared);
  const wholeMost = whole === null ? null : partSteps(whole.chain.steps, wholeMethod, wholeDeclared).steps;
  const noted = partMadeOf(part.steps[0].recipe?.id ?? null);
  if (noted === undefined) return { ...part, made: false, bound: bound(wholeMost) };
  const madeAs = (steps, as) => steps.map((step, k) => ({ ...step, ...as[k] }));
  return { ...part, steps: madeAs(part.steps, noted.steps), made: true, bound: bound(wholeMost === null || noted.whole === null ? wholeMost : madeAs(wholeMost, noted.whole)) };
}

/**
 * By output of a step of `steps`, the elements it holds at most, its declared length; planned once it is first asked
 * (a second part made of what its first made hands over none).
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps
 * @returns {(from: {step: number, output: string}) => number}
 */
function declaredLengths(steps) {
  let planned = null;
  return from => {
    planned ??= stepsPlanned(steps, { transport: chainTransport(), workers: 1 });
    return planned[from.step].specs[from.output].length;
  };
}

/**
 * What the passes of a run's plans that compute read, as a price says it:
 * the traversals, those that read the matrix from its source (the rest
 * read what the run holds of it), the bytes fetched over those, what kept
 * parts hold of the matrices read already and what the run adds to them
 * (each matrix's, of the first pass over it), and which matrix the run
 * reads (the last of its methods that reads one).
 */
function passesPriced(plans, chain, engine) {
  const said = { passes: 0, matrixReads: 0, fewestReads: 0, downloadBytes: 0, keptBytes: 0, keepsBytes: 0, reads: null };
  plans.forEach((plan, at) => {
    const role = matrixRoleOf(plan);
    if (role === null || plan.reuse || plan.kept === true) return;
    const own = chain.methods[at];
    // Each step's reads of its own pass; a later step's are all later ones (`chain.js`).
    let t = 0;
    const reading = passGenesOf(plan);
    /** By matrix read, the first pass over it. */
    const firsts = new Map();
    for (const step of own.steps) {
      const fill = own.fills.find(each => each.step === step && each.pass !== undefined && each.part !== 'order');
      if (fill === undefined) continue;
      const pass = own.passes[fill.pass];
      const { matrix } = reading.get(fill.pass);
      if (!firsts.has(matrix)) firsts.set(matrix, pass);
      const { traversals, reads, fewestReads, againShare } = engine.steps[step];
      said.passes += traversals;
      said.matrixReads += reads;
      said.fewestReads += fewestReads;
      // What the reader holds of the pass is not fetched again (`againShare`).
      for (let end = t + reads; t < end; t++) said.downloadBytes += (t === 0 ? 1 : againShare) * traversalCost(pass.facts, t, false, engine.mostBytes).bytes;
    }
    if (firsts.size === 0) return;
    for (const { facts } of firsts.values()) {
      const cost = costOf(facts, engine.mostBytes);
      said.keptBytes += cost.keptBytes;
      said.keepsBytes += cost.keepsBytes;
    }
    const input = plan.inputs[role];
    said.reads = { matrix: matrixValue(/** @type {any} */ (input)), modality: input.modality, orientation: (firsts.get(role) ?? [...firsts.values()][0]).facts.orientation, values: plan.resolved.params?.values ?? null };
  });
  return said;
}

/**
 * The gene selection a plan reads (its `genes` input), as a price names
 * it: its key (null where no column marks them), its words, and whether a
 * computation makes it or made it; null for a method that reads none.
 *
 * @param {import('./resolve.js').MethodPlan} plan
 */
function genesRead(plan) {
  const input = plan.method.inputs.find(each => each.kind === 'genes');
  if (input === undefined) return null;
  const read = plan.inputs[input.role];
  return { key: read.key, words: read.key ?? genesWords(/** @type {any} */ (read)), computed: read.key !== null && 'result' in read.from };
}

/**
 * How many of the genes its result rests on the data of a plan hold: of the library file it reads (`library-inputs.js`),
 * or of its reference's components (`kernel.geneOverlap`); null where it reads neither, or does not know the components'.
 *
 * @param {import('./resolve.js').MethodPlan} plan
 * @returns {import('../../data/gene-overlap.js').GeneOverlap|null}
 */
function geneOverlapOf(plan) {
  const read = Object.values(plan.inputs).find(input => input.overlap !== undefined);
  if (read !== undefined) return read.overlap;
  const held = plan.method.kernel.geneOverlap?.(plan.shape) ?? null;
  return held === null ? null : { ...held, from: null };
}

/**
 * What the reader holds beside the steps of a run's chain while it hands
 * them their inputs, by the step a plan of them starts at: at most at once,
 * of those steps as they are planned (`fillsHeldOf`; `kernel-run.js`
 * `planFor` judges each plan it tries with it, for the price and the run
 * alike).
 *
 * @param {import('./resolve.js').MethodPlan[]} plans - Bounded (`boundedPlans`)
 * @param {ReturnType<typeof chainOf>} chain - Theirs
 * @returns {(from: number) => import('../worker-pool/kernel-run.js').FillsBeside}
 */
function fillsBeside(plans, chain) {
  const decode = passDecodeWorkers();
  return from => planned => {
    let most = 0;
    plans.forEach((plan, at) => {
      if (plan.reuse || plan.kept === true) return;
      for (const bytes of fillsHeldOf(plan, chain.methods[at], chain, planned, from, decode).values()) most = Math.max(most, bytes);
    });
    return most;
  };
}

/**
 * What a run costs, as every reader takes it.
 *
 * @typedef {{ms: number|null, startMs: number, peakBytes: number, downloadBytes: number, passes: number, matrixReads: number, fewestMatrixReads: number,
 *   residentBytes: number,
 *   keptBytes: number, keepsBytes: number, reads: null|{matrix: string, modality: string|null, orientation: 'cells'|'genes', values: string|null},
 *   workers: number, transport: 'shared'|'handed',
 *   estimated: boolean, upTo: boolean, usualMs: number|null, mostWhy: string|null, atLeast: boolean, bounded: boolean, cells: number,
 *   steps: Array<{method: string, title: string, ms: number|null, upTo: boolean, usualMs: number|null, atLeast: boolean, why: string, reuse: boolean, result: string|null}>,
 *   fetchBytes: number, resolved: Object, genes: null|{key: string|null, computed: boolean}, geneOverlap: null|import('../../data/gene-overlap.js').GeneOverlap,
 *   limit: null|{what: string, words: string}, smaller: null|{cells: number, ms: number|null, upTo: boolean, usualMs: number|null, peakBytes: number},
 *   downloads: Array<{name: string, bytes: number}>, resultBytes: number, passedOver: Array<{method: string, option: string, keys: string[], instead: string[]}>,
 *   inputsApart: ReadonlyArray<import('./input-cells.js').InputApart>, inputsStale: ReadonlyArray<import('./input-cells.js').InputStale>, instead: Readonly<Record<string, string|null>>,
 *   words: string}} RunPrice
 *   `startMs`: what the run waits for the pool's workers to start where they are not running when it opens its
 *   chain (part of `ms`, and of its first step's: `kernel-run.js` `ChainPrice`); `upTo`: `ms` is of the most the run
 *   does, a step's work the data decide (steps until a change is small), said "up to", and a step's `upTo` the same of
 *   its own time; `usualMs`: of such a time, what most runs take, where its steps say it (else null), and a step's the same of
 *   its own; `mostWhy`: why the most alone is known for certain before it runs, in words (null: its time is no such); `bounded`: what it holds and reads is of the most the run may, a part planned before the first part
 *   made its lengths (`kernel-run.js` `ChainPrice`) or a library file not downloaded yet, so `peakBytes` is a ceiling too;
 *   `atLeast`: `ms` and what it holds, reads and writes are of the least the run takes, a part laid out at that before the
 *   first part made its lengths, said "from" (`bounded` too: neither, said "about"), and a step's `atLeast` that its own
 *   time is the least (`isLeast`); `passes`: the traversals of the matrix the run makes; `matrixReads`: those that read it from its source (the
 *   rest read what the run holds of it), at the most; `fewestMatrixReads`: as many at the fewest, where the run decides
 *   (a traversal made only where an earlier one found it needed; a part planned at its most whose run may hold the
 *   matrix), else `matrixReads`; `residentBytes`: what the run holds of the matrix to read it once (part of
 *   `peakBytes`; 0 when it reads it on every traversal); `downloadBytes`: what it fetches (not what it decodes);
 *   `downloads`: the library files it downloads first, whose sizes are then the most the library's list says; `resultBytes`: what it writes;
 *   `keptBytes`: what this browser's kept parts hold of what it reads; `keepsBytes`: what it adds to them; `reads`:
 *   the matrix it reads and the values it computes from (null: it reads none); `fetchBytes`: what its passes over the
 *   matrix fetch over the link (0 for a file of this machine, or one this browser keeps); `resolved`: the params the
 *   asked method's recipe holds, every choice left to the data resolved (a flavor `auto`, the target it normalizes
 *   to as `target_sum`, absent where its values do not normalize); `genes`: the gene selection it reads (`key` null:
 *   every gene; `computed`: a computation makes it, or made it), null for a method that reads none; `geneOverlap`: how
 *   many of the genes of the library file it reads the data hold, or of its reference's components both datasets do
 *   (null: it reads neither, or the components are known once the run made them); `passedOver`: the
 *   stored latent spaces an option left to Automatic passed over (`passedOverOf`), the other way to run it;
 *   `inputsApart`: what the asked method reads as it is though it is of other cells (`input-cells.js`), `inputsStale` though it is out of date; `instead`: by option left to Automatic, what
 *   is read that was made on the run's cells in place of what it finds (`MethodPlan.instead`)
 */

/**
 * The price of a run, as every reader takes it, but the cells it would fit
 * at (`smaller`), which is an offer to who asks before running (`priceWithOffer`).
 *
 * @param {import('./resolve.js').MethodPlan[]} given
 * @returns {Steps<Readonly<RunPrice>>}
 */
function* priceSteps(given) {
  // What a run makes on the reference first (`MethodPlan.inner`) is priced in its place, before the plan that reads it.
  const { plans, at: placed } = withInner(given);
  const { chain, engine, methodMs: placedMs, ms } = yield* pricePlans(plans);
  // By plan placed: whether a step of its own is priced at the most a run does (`kernel-run.js` `ChainPrice`).
  const placedUpTo = plans.map((plan, at) => !plan.reuse && plan.kept !== true && chain.methods[at].steps.some(step => engine.steps[step].upTo));
  // And what most runs take of it, where its steps say so.
  const placedTimes = plans.map((plan, at) => {
    const own = plan.reuse || plan.kept === true || engine === null ? [] : chain.methods[at].steps.map(step => engine.steps[step]);
    const usual = usualOf(own);
    return { ms: placedMs[at], upTo: placedUpTo[at], usualMs: usual === null || placedMs[at] === null ? null : placedMs[at] - (own.reduce((sum, step) => sum + step.ms, 0) - usual) };
  });
  // And whether one is at the least, with nothing beside it at its most (`isLeast`).
  const placedAtLeast = plans.map((plan, at) => !plan.reuse && plan.kept !== true && plan.downloads.length === 0 && chain.methods[at].steps.some(step => engine.steps[step].atLeast));
  // By plan given: its own time with what is made for it on the reference.
  const ownOf = (placedOf, at) => placedOf.slice(at === 0 ? 0 : placed[at - 1] + 1, placed[at] + 1);
  const methodMs = given.map((plan, at) => {
    const own = ownOf(placedMs, at);
    return own.some(each => each === null) ? null : own.reduce((sum, each) => sum + each, 0);
  });
  const computing = plans.filter(plan => !plan.reuse && plan.kept !== true);
  // A pass whose genes with entries the reader does not know yet is priced over every selected gene: where a step's
  // work follows that count (it would be less over none), the price is an estimate until they are counted.
  const unknownCount = computing.some(unknownGenesWithEntries)
    && (yield* pricePlans(plans.map(plan => ({ ...plan, unknownGenesAs: 0 })))).ms !== ms;
  // A pass that fetches at a pace no pass has measured of the host is priced at the link's round trips: an estimate
  // until one has.
  const unknownPace = computing.some(plan => unknownPassPace(plan, engine?.mostBytes));
  const downloads = computing.flatMap(plan => plan.downloads);
  // What only the run shows of each step whose time is the most the data may make it.
  const mostWhy = mostWhyOf(plans.map((plan, at) => (placedUpTo[at] ? plan.method.mostWhy : null)));
  const bounds = boundsOf(engine, downloads);
  const limit = limitOf(engine, bounds);
  const passed = engine === null ? passesPriced([], chain, engine) : passesPriced(plans, chain, engine);
  const price = {
    ms,
    startMs: engine?.startMs ?? 0,
    // Each chain it opens, with what the reader holds beside it.
    peakBytes: engine?.mostBytes ?? 0,
    // What the run fetches of the dataset: its reads of the file's elements, at what the store keeps of them
    // (`resolve.js` `readBytes`), and its passes' fetches.
    downloadBytes: computing.reduce((sum, plan) => sum + plan.readBytes, 0) + passed.downloadBytes,
    passes: passed.passes,
    matrixReads: passed.matrixReads,
    fewestMatrixReads: passed.fewestReads,
    residentBytes: engine?.residentBytes ?? 0,
    keptBytes: passed.keptBytes,
    keepsBytes: passed.keepsBytes,
    reads: passed.reads,
    fetchBytes: passed.downloadBytes,
    resolved: plans[plans.length - 1].resolved.params,
    genes: genesRead(plans[plans.length - 1]),
    geneOverlap: geneOverlapOf(plans[plans.length - 1]),
    workers: engine?.workers ?? 1,
    transport: engine?.transport ?? chainTransport(),
    estimated: (engine?.estimated ?? false) || unknownCount || unknownPace,
    upTo: engine?.upTo ?? false,
    usualMs: usualMsOf({ engine, ms }),
    mostWhy,
    ...bounds,
    cells: given[given.length - 1].scope.n,
    downloads,
    resultBytes: computing.includes(plans[plans.length - 1]) ? givenBytes(chain.methods[plans.length - 1], engine) : 0,
    steps: given.map((plan, at) => ({
      method: plan.method.id, title: stepTitle(plan.method, plan.sweep), ms: methodMs[at], upTo: ownOf(placedUpTo, at).some(Boolean), usualMs: usualOf(ownOf(placedTimes, at)), atLeast: ownOf(placedAtLeast, at).some(Boolean), why: plan.why, reuse: plan.reuse || plan.kept === true,
      result: plan.reuse ? plan.id : null,
    })),
    limit: limit === null ? null : { what: limit.what, words: limit.words },
    smaller: null,
    passedOver: passedOverOf(plans),
    inputsApart: plans[plans.length - 1].reuse ? [] : plans[plans.length - 1].inputsApart,
    inputsStale: plans[plans.length - 1].reuse ? [] : plans[plans.length - 1].inputsStale,
    instead: plans[plans.length - 1].instead,
    roomBytes: engine?.roomBytes ?? 0,
    words: '',
  };
  price.words = wordsOf(plans, price, { spilledBytes: engine?.spilledBytes ?? 0 });
  const { roomBytes: _room, ...said } = price;
  return Object.freeze(said);
}

/**
 * The price of a run's plans (`priceSteps`), worked in slices on the page's
 * thread: planning takes time that grows with the run's steps (a method
 * that runs its programs on every sample) and the sizes tried.
 *
 * @param {import('./resolve.js').MethodPlan[]} plans
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<Readonly<RunPrice>>}
 */
export function priceOfPlans(plans, { signal = null } = {}) {
  return finishStepsInSlices(priceSteps(plans), { signal });
}

/**
 * The price of a run's plans for who may still choose its
 * cells: of a run that may not finish here, with the most cells it would
 * fit at (`smallerOf`), said at the end of its words; none where its price
 * is of the least it takes, which promises no size to fit.
 *
 * @param {import('./resolve.js').MethodPlan[]} plans
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<Readonly<RunPrice>>}
 */
export async function priceWithOffer(plans, { signal = null } = {}) {
  const price = await priceOfPlans(plans, { signal });
  const smaller = price.limit === null || isLeast(price) ? null : await finishStepsInSlices(smallerOf(withInner(plans).plans, price.ms), { signal });
  if (smaller === null) return price;
  return Object.freeze({ ...price, smaller, words: `${price.words} Or ${formatCountOf(smaller.cells, 'cell')}: ${timeSaid(smaller).words}.` });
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
 * @param {{signal?: AbortSignal|null, reference?: Object|null, asIs?: boolean}} [options] - `reference`: a holder of
 *   the reference the method reads, open (`reference.js` `peek`); none: a method that reads one is refused, not
 *   priced; `asIs`: a computed input that is out of date is read as it is, not made again first
 * @returns {Promise<Readonly<RunPrice>>} Rejects with the refusal Run itself would give (an array
 *   that is not there, a name the file stores); never for the run's size
 */
export async function priceRun(resolver, type, params = {}, { signal = null, reference = null, asIs = false } = {}) {
  const method = METHODS.find(each => each.action === type);
  if (method === undefined) throw new RangeError(`"${type}" is no method's action.`);
  const plans = await resolver.runPlans(method, { ...method.options.defaults(), ...params }, { signal, asIs, pricing: true, reference });
  // A price sizes its kernel as a run does: a measurement of the sizing as good as a run's.
  for (const plan of plans) noteSized(plan);
  return priceWithOffer(plans, { signal });
}
