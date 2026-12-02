/**
 * @fileoverview What a run costs before it starts: one price, read by the
 * form's status line, `compute.price`, the estimate an agent's heavy-work
 * card is judged by, the queue's progress and the job's plan line.
 *
 * A price is made of the run's own plan (`resolve.js` `runPlans`: the
 * method with what it needs first, each resolved against the state shown):
 * the engine prices the chain of their programs (`worker-pool/kernel-run.js`
 * `priceChain`: time from what each phase costs on this machine, the bytes
 * held at the peak, the workers and the transport), and what a method's
 * reads, storing and landing take is added from what its earlier runs on
 * this page took a cell, with what its action spends of its own (its
 * stages, the same whatever its size: `actionMs`). A start of the pool's
 * workers under way is counted for what is left of it when the run opens
 * its chain, after its action's first stages: the two go on together. A
 * method whose result is here already costs nothing.
 *
 * **Never a refusal.** A run that may not finish here (its memory is more
 * than the page may use) is priced all the same, with why (`limit`) and
 * the number of cells it would fit at (`smaller`); Run stays the person's.
 * A price is refused only for what Run itself would refuse (an array that
 * is not there, a name the file stores).
 *
 * **A share never costs more than a larger share:** every part of a price
 * is a count of the cells (or of the graph's entries) times a rate, with
 * the engine's own rule holding where the search changes kind. Its memory
 * has the one exception the reader holds: a share of fewer than every cell
 * is read through a gather of its rows and the lookups of them, which every
 * cell is not (`fillsHeldOf`).
 *
 * **The memory at its peak** is the engine's (the chain's arena) and what
 * the reader holds beside it at once: the fills of one step run together
 * (`kernel-run.js` `Chain.run` asks for every input of a step at once), so
 * the step whose fills hold the most is added, each fill by the one rule
 * of what a fill holds (`data/anndata/reader/fill-held.js`), which the
 * reader counts its fills by.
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

import { chainTransport, passEntryNs, passIntakeNs, priceChain } from '../worker-pool/kernel-run.js';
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
import { passKey, runChain } from './chain.js';
import { METHODS, methodOf } from './methods/index.js';
import { shownElements } from './landing.js';

/** The share of what the page may still use from which a price says its memory. */
const MEMORY_SAID_FROM = 0.1;

/**
 * What the reader takes to hand a step the inputs of one kind it reads
 * (`fillKindOf`), asked at once, before this page measured fills of that
 * kind: a time for the reads together and a time an element, as measured
 * on this machine (developer doc 40). An element of the file is decoded as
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
 * they give. Measured on this machine: by genes, Suo's first traversal
 * (developer doc 40).
 */
export const STATED_PASS_ENTRY_NS = Object.freeze({ cells: 14, genes: 0.5 });

/**
 * What the thread that fills a pass's stream spends on a decoded byte it
 * takes in before this page measured one (`passIntakeNs`), whichever way
 * the pass reads: handing each chunk to a decoder and taking its answer,
 * placing it in its range, converting it (64-bit integers widened), posting
 * the block. The same quantity the passes measure (each place that thread
 * spends it counts it to the pass's activity, `ReadActivity.spent`), as this
 * machine measured it on Suo by genes on both transports and the PBMC by
 * cells: the median of those passes (developer doc 40).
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
 * What a method's action spends of its own before this page measured one,
 * in milliseconds (`run.js` `ActionTime`): everything of its run besides
 * its programs, the reader's fills, storing, landing and the wait for the
 * pool's workers to start, until its result has landed -- its stages: its
 * plans resolved, its result claimed, the reader's plan of its pass and the
 * positions of the genes it reads, its answer read, the history's reading
 * of its inputs -- the same for every method whatever its size; and of that, what comes
 * before it opens its chain (`beforeChainMs`). Measured on this machine
 * (developer doc 40).
 */
export const STATED_ACTION = Object.freeze({ ms: 25, beforeChainMs: 12 });

/** How many of the latest measurements of one thing (fills of a kind, stores, landings) its price is fitted to. */
const SAMPLES_FITTED = 16;
/** The fills this page measured most recently, by what they read (`fillKindOf`), each `[elements, ms]`. @type {Map<string, Array<[number, number]>>} */
const filled = new Map();
/** The results this page stored most recently, each `[elements, bytes, ms]`. @type {Array<[number, number, number]>} */
const stores = [];
/** The landings this page measured of results not shown, most recently, each `[elements, ms]`. @type {Array<[number, number]>} */
const landed = [];
/** The landings this page measured of results shown, most recently, each `[elements, shown, ms]` (`shown`: the elements it showed). @type {Array<[number, number, number]>} */
const landedShown = [];
/** What the actions this page measured most recently spent of their own, each `[ms, beforeChainMs|null]`. @type {Array<[number, number|null]>} */
const actions = [];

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
 * A result of `elements` elements landed in `ms` (its mount and what the
 * page did with it), `shown` of them shown (`shownElements`; 0 for a result
 * not asked to be shown).
 */
export function noteLanded(elements, ms, shown = 0) {
  if (shown > 0) {
    if (!(elements >= 0) || !(ms >= 0)) return;
    landedShown.push([elements, shown, ms]);
    if (landedShown.length > SAMPLES_FITTED) landedShown.shift();
  } else {
    keepSample(landed, elements, ms);
  }
}

/**
 * An action spent `ms` of its own (`STATED_ACTION`), `beforeChainMs` of it
 * before it opened its chain (null: it ran on a chain an earlier action of
 * its run opened).
 */
export function noteAction(ms, beforeChainMs = null) {
  if (!(ms >= 0) || !Number.isFinite(ms)) return;
  // Part of it, as both are measured on one clock (a difference of the same instants may round apart).
  actions.push([ms, beforeChainMs === null || !Number.isFinite(beforeChainMs) ? null : Math.min(ms, Math.max(0, beforeChainMs))]);
  if (actions.length > SAMPLES_FITTED) actions.shift();
}

/**
 * What an action spends of its own, and of that before it opens its chain:
 * the median of what this page's latest actions measured (each is one
 * action's, of no size: an action that waited for another on its state,
 * or for a gesture to settle, says nothing of the next), as stated before
 * any.
 *
 * @returns {{ms: number, beforeChainMs: number}}
 */
export function actionMs() {
  const median = values => {
    const sorted = [...values].sort((left, right) => left - right);
    const half = sorted.length >> 1;
    return sorted.length % 2 === 1 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
  };
  const before = actions.map(([, ms]) => ms).filter(ms => ms !== null);
  return {
    ms: actions.length === 0 ? STATED_ACTION.ms : median(actions.map(([ms]) => ms)),
    beforeChainMs: before.length === 0 ? STATED_ACTION.beforeChainMs : median(before),
  };
}

/**
 * The time of something of `size` that takes a fixed time and a time a
 * unit of its size, fitted to `samples` (each `[size, ms]`, as this page
 * measured them; least squares, neither part below 0); from one size
 * measured, the stated parts (`fixedMs`, `perUnitMs`) scaled to its time,
 * so a measurement of one size says how fast this page is at both; before
 * any, as stated.
 */
function fittedMs(samples, size, fixedMs, perUnitMs) {
  const stated = count => fixedMs + count * perUnitMs;
  const sizes = new Set(samples.map(([count]) => count));
  if (sizes.size < 2) {
    if (samples.length === 0) return stated(size);
    const [count, ms] = samples[samples.length - 1];
    return (ms * stated(size)) / stated(count);
  }
  const n = samples.length;
  const meanX = samples.reduce((sum, [count]) => sum + count, 0) / n;
  const meanY = samples.reduce((sum, [, ms]) => sum + ms, 0) / n;
  let over = 0;
  let under = 0;
  for (const [count, ms] of samples) {
    over += (count - meanX) * (ms - meanY);
    under += (count - meanX) * (count - meanX);
  }
  let perUnit = Math.max(0, over / under);
  let fixed = meanY - perUnit * meanX;
  if (fixed < 0) {
    fixed = 0;
    perUnit = samples.reduce((sum, [count, ms]) => sum + count * ms, 0) / samples.reduce((sum, [count]) => sum + count * count, 0);
  }
  return fixed + perUnit * size;
}

/**
 * What the reader takes to hand over inputs of `elements` of the kind
 * `kind` together (`fittedMs` over the fills of that kind this page
 * measured, as stated before any).
 */
function fillMs(kind, elements) {
  const stated = statedFill(kind);
  return fittedMs(filled.get(kind) ?? [], elements, stated.readMs, stated.elementNs / 1e6);
}

/**
 * What storing a result of `elements` elements holding `bytes` takes: a
 * time an element and a time a byte, fitted to the stores this page
 * measured (least squares through no fixed part, neither below 0); from
 * stores all of one shape (one store, or each the same elements to the
 * byte), the stated parts scaled to the latest, as `fittedMs` does; before
 * any, as stated.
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
 * What landing a result of `elements` elements costs, `shown` of them
 * shown (`shownElements`, for a result asked to be shown; else 0): its mount,
 * fitted to the landings of results not shown this page measured (`fittedMs`,
 * as stated before any), and a time an element shown, what this page's
 * shown landings took beyond their mount, an element shown (as stated
 * before any). Also what applying a recorded Compute step again in its
 * place costs, its result found under its recipe or mounted to be made on
 * first need, never computed there.
 *
 * @param {number} elements
 * @param {number} [shown]
 * @returns {number} Milliseconds
 */
export function landingMs(elements, shown = 0) {
  const mounted = count => fittedMs(landed, count, STATED_LANDING.landingMs, STATED_LANDING.elementMs);
  if (shown === 0) return mounted(elements);
  let shownMs = STATED_LANDING.shownElementMs;
  if (landedShown.length > 0) {
    shownMs = landedShown.reduce((sum, [count, each, ms]) => sum + Math.max(0, ms - mounted(count)) / each, 0) / landedShown.length;
  }
  return mounted(elements) + shown * shownMs;
}

/** Forget what this page measured (tests). */
export function forgetMeasured() {
  filled.clear();
  stores.length = 0;
  landed.length = 0;
  landedShown.length = 0;
  actions.length = 0;
}

/**
 * The role of the `expression` input of a plan's method, whose matrix the
 * run reads in a pass; null for a method that reads no matrix.
 *
 * @param {{method: {inputs: ReadonlyArray<{role: string, kind: string}>}, facts?: Object|null}} plan
 * @returns {string|null}
 */
export function matrixRoleOf(plan) {
  if (plan.facts === null || plan.facts === undefined) return null;
  return plan.method.inputs.find(input => input.kind === 'expression')?.role ?? null;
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
 * @returns {Map<string, {genes: string|null}>}
 */
export function passGenesOf(plan) {
  const out = new Map();
  for (const step of plan.method.kernel.chain(plan.resolved, plan.shape).steps) {
    for (const { matrix, genes = null } of Object.values(step.streams ?? {})) out.set(passKey(matrix, genes), { genes });
  }
  return out;
}

/** The reader's facts of a plan's pass over the genes of its input `genes` (null: every gene). */
function factsOfPass(plan, genes) {
  if (genes === null || (plan.selection?.role === genes && plan.inputs[genes]?.key === null)) return plan.facts;
  if (plan.selection?.role !== genes) throw new TypeError(`Method '${plan.method.id}': a stream reads the genes of its input '${genes}', which its plan has no pass of.`);
  return plan.selection.facts;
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
  for (const [key, { genes }] of passGenesOf(plan)) {
    const facts = factsOfPass(plan, genes);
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
  for (const [key, { genes }] of passGenesOf(plan)) {
    const facts = factsOfPass(plan, genes);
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
  for (const { genes } of passGenesOf(plan).values()) {
    const facts = factsOfPass(plan, genes);
    const first = traversalCost(facts, 0, plan.remake === true);
    if (first.requests > 0 && first.readNs === null && (facts.link?.passRequestMs ?? null) === null) return true;
  }
  return false;
}

/** The engine chain of a run's plans (`chain.js`). */
export function chainOf(plans) {
  return runChain(plans.map(plan => ({ method: plan.method, resolved: plan.resolved, shape: plan.shape, reuse: plan.reuse, feeds: plan.feeds, passes: plan.reuse ? {} : passesOf(plan) })));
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
    case 'result': return input.keys?.[fill.part] !== undefined || (input.abstraction !== undefined && Object.hasOwn(ABSTRACTION_PARTS, fill.part));
    default: return true;
  }
}

/**
 * The parts a graph of groups read as a result (a PAGA, `uns.abstraction`)
 * is handed over as (`run.js`), each with the slot it is read from: each
 * cell's group, the codes of the record's groups field; and the record's
 * connectivities as `paga-record.js` lists them (the upper triangle's
 * groups and weights) and its places, read whole.
 */
export const ABSTRACTION_PARTS = Object.freeze({ codes: 'obs', edgeA: 'uns', edgeB: 'uns', edgeW: 'uns', pos: 'uns' });

/**
 * The slot of the element a fill of a `result` input hands over: its part
 * is a role of the method whose result is read (`resolve.js`), whose
 * output says where it is, or a part of a graph of groups it reads
 * (`ABSTRACTION_PARTS`).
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
  if (output === undefined && Object.hasOwn(ABSTRACTION_PARTS, part) && superset.some(each => each.structure === 'uns.abstraction')) return ABSTRACTION_PARTS[part];
  if (output === undefined) throw new TypeError(`Method '${method.id}': its input '${role}' reads no role '${part}' of a result.`);
  return output.slot;
}

/**
 * Whether a fill hands over rows of an `obsm` element, one a cell: a latent
 * space, the fates that weigh a pseudotime's lineages, or a result's
 * element held there. The reader hands those over as whole rows, named by
 * the cells they are of where it meets them in another order than the
 * scope's (`compute-reads.js` `fillObsmRows`).
 *
 * @param {{id: string, inputs: ReadonlyArray<{role: string, kind: string, of: string|null}>}} method - The method that reads it
 * @param {{role: string, part: string}} fill
 * @returns {boolean}
 */
export function readsObsmRows(method, { role, part }) {
  const kind = method.inputs.find(input => input.role === role)?.kind;
  return kind === 'latent' || (kind === 'pseudotime' && part === 'weights') || (kind === 'result' && resultPartSlot(method, role, part) === 'obsm');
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
  const cells = plan.shape.cells;
  // A gene axis's column, and an uns array of a result (its eigenvalues), are read whole: they hold no cells.
  const whole = kind === 'genes' || kind === 'families' || (kind === 'result' && resultPartSlot(plan.method, fill.role, fill.part) === 'uns');
  if (whole) return { whole: handedBytes, handed: { rows: length, rowBytes: handedBytes / Math.max(1, length) } };
  const rowBytes = handedBytes / Math.max(1, cells);
  const every = plan.scope.digest === null && cells === plan.scope.datasetCells;
  if (kind === 'expression' && fill.part === 'order') {
    return { own: passRowsMostBytes(cells, { modality: plan.modality !== null }), rows: scopeRowsMostBytes({ cells, every }), handed: { rows: cells, rowBytes } };
  }
  const input = plan.inputs[fill.role];
  const fromResult = 'result' in input.from;
  const codes = kind === 'labeling' || kind === 'cell' || kind === 'categories' || (kind === 'result' && fill.part === 'codes' && input.abstraction !== undefined);
  const rows = readsObsmRows(plan.method, fill);
  const { rows: scopeRows, ...parts } = fillPartsMost({
    cells, every, storedRows: plan.scope.datasetCells,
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
  return input !== undefined && 'result' in input.from && input.ownRows !== true ? `result ${input.from.result}` : 'stored';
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
  const cells = plan.shape.cells;
  const every = plan.scope.digest === null && cells === plan.scope.datasetCells;
  const graphs = new Set();
  for (const fill of own.fills) {
    if (fill.pass !== undefined && fill.part !== 'order') {
      add(fill.step, readerBytes(plan, own.passes[fill.pass], decodeWorkers, engine.steps[fill.step].streamBytes?.[fill.input] ?? 0));
      share(fill.step, 'stored', scopeRowsMostBytes({ cells, every }));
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
  let ms = landingMs(plan.outputs.length, plan.params?.show === true ? shownElements(plan.outputs).length : 0);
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
 *   reader takes to hand it its inputs, storing its result and landing it (`besideMs`) and what its action spends of
 *   its own (`actionMs`; null: a program has no rate yet)
 */
export function pricePlans(plans, { ownBytes = 0 } = {}) {
  const chain = chainOf(plans);
  const action = actionMs();
  // A start of the pool's workers under way goes on while the run's first action makes its way to its chain: the run
  // waits for what is left of it then, not for both.
  const engine = chain.steps.length === 0 ? null : priceChain(chain.steps, { ownBytes, opensAfterMs: action.beforeChainMs });
  const methodMs = plans.map((plan, at) => {
    // A result the state shows, or one kept in this browser that its turn finds, is not computed.
    if (plan.reuse || plan.kept === true) return 0;
    let ms = 0;
    for (const step of chain.methods[at].steps) {
      const priced = engine.steps[step].ms;
      if (priced === null) return null;
      ms += priced;
    }
    return ms + besideMs(plan, chain.methods[at], chain, engine) + action.ms;
  });
  return { chain, engine, methodMs, ms: methodMs.some(ms => ms === null) ? null : methodMs.reduce((sum, ms) => sum + ms, 0) };
}

/** The reader's facts of a matrix as a pass over `cells` of its rows would have them: its entries by their share (its cost, `costOf`). */
function factsAt(facts, cells) {
  const share = facts.rows === 0 ? 0 : Math.min(1, cells / facts.rows);
  return { ...facts, rows: Math.min(cells, facts.rows), entries: Math.ceil(facts.entries * share), entriesExact: false };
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

/** `plans` as they would be on `cells` of the scope's cells: every size scaled, every rule asked again. */
function plansAt(plans, cells) {
  const all = plans[plans.length - 1].scope.n;
  return plans.map(plan => {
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

/** The most cells of the scope a run with a limit would fit at, with its price there; null when it fits at none. */
function smallerOf(plans) {
  const fits = cells => {
    try {
      const at = plansAt(plans, cells);
      const priced = pricePlans(at);
      return priced.engine === null || priced.engine.limit === null ? { ...priced, peakBytes: (priced.engine?.peakBytes ?? 0) + fillsPeakBytes(at, priced.chain, priced.engine) } : null;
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

const about = ms => (ms === null ? 'time not known yet' : `about ${formatDuration(ms)}`);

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
  if (first.length === 0) {
    const read = asked.method.inputs.find(input => input.option !== null && readWords(input.kind, asked.inputs[input.role]) !== null);
    if (read !== undefined) parts.push(readWords(read.kind, asked.inputs[read.role]));
    parts.push(formatCountOf(asked.scope.n, 'cell'));
  }
  parts.push(plans.every(plan => plan.reuse || plan.kept === true) ? 'computed already' : about(price.ms));
  const reading = readingWords(price, fewestReads);
  if (reading !== null) parts.push(reading);
  // An output stream the room does not hold is kept aside in this browser's storage while the run reads it. Planned
  // at a second part's most, it is what the run may keep, at most: the run plans that part at what its first made.
  if (spill.bytes > 0) parts.push(`${spill.bounded ? 'may keep up to' : 'keeps'} ${formatBytes(spill.bytes)} aside in this browser's storage while it runs`);
  parts.push(...passedOverWords(price.passedOver, asked.method.id));
  if (price.roomBytes > 0 && price.peakBytes >= price.roomBytes * MEMORY_SAID_FROM) parts.push(formatBytes(price.peakBytes));
  let line = parts.join(' · ');
  line = upperFirst(line);
  if (price.limit !== null) {
    line += ` · ${price.limit.words}`;
    if (price.smaller !== null) line += ` Or ${formatCountOf(price.smaller.cells, 'cell')}: ${about(price.smaller.ms)}.`;
  }
  return line;
}

/**
 * Whether what a run's chain keeps aside rests on lengths a first part makes: a method in two parts (`chain.js`
 * `MethodSteps.part`) is priced in one chain at the most its second part can hold, and the run plans that part, what
 * it holds and what it keeps aside, once the first has made it (`run.js` `openSecondPart`); the price plans the
 * methods after it in that chain too, which the run opens apart (`chainSplit`).
 *
 * @param {ReturnType<typeof chainOf>} chain
 */
const spillBounded = chain => chain.methods.some(method => method.part !== null);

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
 * The most the reader holds at once beside a run's chain: of every step of
 * its plans that compute, what its fills hold together (`fillsHeldOf`).
 */
function fillsPeakBytes(plans, chain, engine) {
  if (engine === null) return 0;
  const decode = passDecodeWorkers();
  let most = 0;
  plans.forEach((plan, at) => {
    if (plan.reuse || plan.kept === true) return;
    for (const bytes of fillsHeldOf(plan, chain.methods[at], chain, engine, decode).values()) most = Math.max(most, bytes);
  });
  return most;
}

/**
 * The price of a run, as every reader takes it.
 *
 * @param {import('./resolve.js').MethodPlan[]} plans
 * @returns {{ms: number|null, startMs: number, peakBytes: number, downloadBytes: number, passes: number, matrixReads: number, residentBytes: number,
 *   keptBytes: number, keepsBytes: number, reads: null|{matrix: string, modality: string|null, orientation: 'cells'|'genes', values: string|null},
 *   workers: number, transport: 'shared'|'handed',
 *   estimated: boolean, cells: number, steps: Array<{method: string, title: string, ms: number|null, why: string, reuse: boolean}>,
 *   fetchBytes: number, resolved: Object, genes: null|{key: string|null, computed: boolean},
 *   limit: null|{what: string, words: string}, smaller: null|{cells: number, ms: number|null, peakBytes: number},
 *   passedOver: Array<{method: string, option: string, keys: string[], instead: string[]}>, words: string}}
 *   `startMs`: what the run waits for the pool's workers to start where they are not running when it opens its
 *   chain (part of `ms`, and of its first step's: `kernel-run.js` `ChainPrice`); `passes`: the traversals of the matrix the run makes; `matrixReads`: those that read it from its source (the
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
export function priceOfPlans(plans) {
  const { chain, engine, methodMs, ms } = pricePlans(plans);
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
    peakBytes: (engine?.peakBytes ?? 0) + fillsPeakBytes(plans, chain, engine),
    // What the run is handed from the dataset: read from the file unless the browser holds it already.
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
    cells: plans[plans.length - 1].scope.n,
    steps: plans.map((plan, at) => ({ method: plan.method.id, title: plan.method.title, ms: methodMs[at], why: plan.why, reuse: plan.reuse || plan.kept === true })),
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
 * What a run of `compute.<method>` would cost here, before it starts.
 *
 * @param {ReturnType<typeof import('./resolve.js').createResolver>} resolver - What resolves a run against the
 *   state shown (the page's, `actions.js`)
 * @param {string} type - `compute.<method>`
 * @param {Object} [params] - The options that are not at their default
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<ReturnType<typeof priceOfPlans>>} Rejects with the refusal Run itself would give (an array
 *   that is not there, a name the file stores); never for the run's size
 */
export async function priceRun(resolver, type, params = {}, { signal = null } = {}) {
  const method = METHODS.find(each => each.action === type);
  if (method === undefined) throw new RangeError(`"${type}" is no method's action.`);
  return priceOfPlans(await resolver.runPlans(method, { ...method.options.defaults(), ...params }, { signal, pricing: true }));
}
