/**
 * @fileoverview An enrichment's computation: the columns of a result
 * (`enrichment-source.js`) against a library's sets or network, a worker task
 * a column, and for a ranking a task a set size after it.
 *
 * A ranking is computed in two steps, so a person reads a table within
 * moments and its last digits settle under them:
 * 1. the first draws of every column: each set's score, its size, its first
 *    p-value, and whether random sets of that number can tell it (`pending`);
 * 2. the second stage of the sets they cannot, the sizes that take longest
 *    first. A column's adjusted p-values are taken again as its p-values come.
 *
 * A set's place in the table is decided by the first step alone
 * (`enrichment-table.js` `strongestFirst`), so nothing moves in the second.
 *
 * Each task is a function of what it is handed, with seeds of its own, so the
 * numbers are the same on any number of workers.
 *
 * This module says when each step runs, how long it takes and what is said
 * when it cannot; what each computes is `enrichment-steps.js`.
 *
 * Pure (importable in Node): `compute` runs a task, `ComputeManager.execute`
 * in the app.
 *
 * @module analysis/enrichment/enrichment-run
 */

import { cancel, throwIfAborted } from '../../../utils/abort.js';
import { formatCount } from '../../../utils/format-units.js';
import { nearestMeasuredMs } from '../../../utils/measured-times.js';
import { LIBRARY_REFUSALS, LibraryRefused } from '../../../data/library/library-refused.js';
import { OperationType } from '../operations/operations.js';
import { ENRICHMENT_DISPLAY_KEYS, ENRICHMENT_OPTIONS } from '../options/enrichment-options.js';
import { waitForAvailableSlot } from '../shared/concurrency-utils.js';
import { saidRefusal } from '../shared/run-refusals.js';
import { testedAgainst } from './enrichment-library.js';
import { enrichmentReads, enrichmentSeeds, FIRST_PAYLOAD, firstTable, secondPayload, takeSecond } from './enrichment-steps.js';
import { libraryOf } from './enrichment-words.js';

/**
 * @typedef {Object} EnrichmentTable - What a column says of the sets tested, one a place
 * @property {number} genes - The genes ranked, or in the background
 * @property {number} largest - The most genes a set has here, whatever size was asked for
 * @property {Int32Array} set - The set, as the library numbers it
 * @property {Int32Array} size - Its genes here
 * @property {Float64Array} p
 * @property {Float64Array} adjusted - Benjamini-Hochberg over this column's sets
 * @property {number} [tied] - Ranked: the genes a gene before them has the score of
 * @property {Float64Array} [es] @property {Float64Array} [nes] @property {Float64Array} [log2err]
 * @property {Int32Array} [edge] - Ranked: how many genes the leading edge has
 * @property {Uint8Array} [refined] - Ranked: 1 where p is the second stage's
 * @property {Uint8Array|null} [pending] - Ranked: 1 where p is still to come from it; null when none is
 * @property {number} [list] - A list: its genes in the background
 * @property {Int32Array} [overlap] @property {Float64Array} [fold]
 * @property {Float64Array} [score] - Activity
 */

/** What a ranking costs one thread, in ms: whatever the library, each of its first sets, and one past them, which mostly shares their sizes. */
const MS_A_RANKING = Object.freeze({ any: 490, first: 9.1, sets: 1800, further: 2.1 });

/** What the latest rankings took on this page, each `[stated ms, ms]`: how fast its machine is, busy as it is. @type {Array<[number, number]>} */
const rankingsTook = [];
const RANKINGS_KEPT = 16;

/**
 * @typedef {Object} RankingWork
 * @property {number} sets - How many the library file has
 * @property {number} columns
 * @property {number} threads
 */

/** What a ranking is stated to take: the draws of each column, over the threads there are. @param {RankingWork} work */
function statedMs({ sets, columns, threads }) {
  const { any, first, sets: most, further } = MS_A_RANKING;
  return (columns * (any + Math.min(sets, most) * first + Math.max(0, sets - most) * further)) / Math.max(1, threads);
}

/**
 * How long a run would take, in ms: a ranking what the rankings of this page
 * took, scaled by what is stated of each, and as stated before the first. A
 * list and an activity take a moment whatever is asked.
 *
 * @param {{method: string} & RankingWork} run
 * @returns {number}
 */
export function enrichmentMs({ method, ...work }) {
  if (method !== 'gsea') return 0;
  const stated = statedMs(work);
  return rankingsTook.length === 0 ? stated : nearestMeasuredMs(rankingsTook, stated, ms => ms);
}

/** A run ended whole, `ms` after its first draw was asked for. @param {{method: string} & RankingWork} run @param {number} ms */
export function noteEnrichmentMs({ method, ...work }, ms) {
  if (method !== 'gsea') return;
  rankingsTook.push([statedMs(work), ms]);
  if (rankingsTook.length > RANKINGS_KEPT) rankingsTook.shift();
}

/**
 * Run every task, `atOnce` at a time in the order given; the first that fails
 * stops the rest.
 *
 * @template T
 * @param {ReadonlyArray<T>} tasks
 * @param {(task: T, signal: AbortSignal) => Promise<void>} run
 * @param {{atOnce: number, signal: AbortSignal|null}} options
 */
async function runTasks(tasks, run, { atOnce, signal }) {
  const stop = new AbortController();
  const either = signal === null ? stop.signal : AbortSignal.any([signal, stop.signal]);
  /** @type {Set<Promise<void>>} */
  const inFlight = new Set();
  /** @type {{error: unknown}|null} */
  let failed = null;
  try {
    for (const task of tasks) {
      await waitForAvailableSlot(inFlight, atOnce);
      if (failed !== null) break;
      throwIfAborted(signal);
      const running = run(task, either).catch(error => {
        failed ??= { error };
        cancel(stop, 'closed', 'Another task of the enrichment failed.');
      }).finally(() => inFlight.delete(running));
      inFlight.add(running);
    }
  } finally {
    await Promise.all(inFlight);
  }
  throwIfAborted(signal);
  if (failed !== null) throw failed.error;
}

/** The operation of a column's first step (`FIRST_PAYLOAD` is what it gets). */
const FIRST_OPERATION = Object.freeze({
  gsea: OperationType.ENRICHMENT_FIRST_DRAWS,
  ora: OperationType.ENRICHMENT_GENE_LIST,
  ulm: OperationType.ENRICHMENT_ACTIVITY,
});

/**
 * What a run reads, laid out: the library's sets on the result's genes, the
 * columns it computes, and the enrichment its tables make.
 *
 * @param {{
 *   source: import('./enrichment-source.js').EnrichmentSource,
 *   within: ReturnType<typeof import('../shared/cells-taken.js').cellsOfResult>,
 *   scope: string|null,
 *   matrix: string,
 *   shown: any,
 *   options: Record<string, any>,
 *   parameters: Record<string, any>,
 *   file: import('../../../data/library/store.js').LibraryFile,
 *   found: import('../../../data/library/library-genes.js').LibraryGenesFound,
 * }} read - `within`: the cells the result is of, and `scope` its option that said which; `matrix`: the option the result ran with; `shown`: the options it is shown with, whose filters a gene list
 *   passes; `parameters`: `options` with the library file by its full name
 * @returns {{sets: import('./enrichment-table.js').Enrichment['sets'], columns: import('./enrichment-source.js').EnrichmentColumn[],
 *   enrichmentOf: (tables: EnrichmentTable[]) => import('./enrichment-table.js').Enrichment}} `enrichmentOf`: with the
 *   tables' numbers as they are now, since a run writes on into the tables it gave
 */
export function enrichmentInputs({ source, within, scope, matrix, shown, options, parameters, file, found }) {
  const { method } = options;
  const { sets, filters, columns } = enrichmentReads({ source, shown, options, kind: testedAgainst(options).kind, data: file.data, geneOf: found.match.geneOf });
  const head = {
    method, filters,
    // What decided it, of what applies to the method.
    parameters: Object.fromEntries(ENRICHMENT_OPTIONS.entries
      .filter(entry => !ENRICHMENT_DISPLAY_KEYS.includes(entry.key) && (entry.when === undefined || entry.when(options)))
      .map(entry => [entry.key, structuredClone(parameters[entry.key])])),
    source: { ...(source.result === undefined ? {} : { result: source.result }), analysis: source.analysis, of: source.of, within, scope, grouping: source.grouping, field: source.field, matrix, foldChange: source.foldChange, read: source.read, notes: source.notes, notTested: source.notTested, cells: source.cells, lists: source.lists },
    library: libraryOf(file, found),
    found: { text: found.text, note: found.note },
    genes: source.genes, sets,
  };
  return { sets, columns, enrichmentOf: tables => ({ ...head, columns: columns.map((column, at) => ({ ...column, ...tables[at] })) }) };
}

/**
 * No set of any column is of the size asked for: which there are, and what to change.
 * @param {Array<{largest: number}>} tables
 * @param {Record<string, any>} options
 */
function noSetInSize(tables, options) {
  const largest = tables.reduce((most, table) => Math.max(most, table.largest), 0);
  const [asked, change] = testedAgainst(options).none(options, largest);
  return new LibraryRefused(LIBRARY_REFUSALS.noSetsInSize, `${asked} (largest ${formatCount(largest)}): ${change}.`);
}

/**
 * @param {{
 *   columns: import('./enrichment-source.js').EnrichmentColumn[],
 *   library: import('./enrichment-steps.js').SetsOnGenes|import('../../../data/library/network-genes.js').NetworkOnGenes,
 *   options: Record<string, any>,
 *   seeds?: {first: number, second: number},
 *   compute: (operation: string, payload: Object, options: {signal: AbortSignal, transfer: false}) => Promise<any>,
 *   atOnce: number,
 *   signal?: AbortSignal|null,
 *   onColumn?: (done: number, total: number) => void,
 *   onFirst?: (tables: EnrichmentTable[]) => void,
 *   onRefined?: (done: number, total: number, share: number) => void,
 * }} run - `options`: Enrichment's; `compute`: a task on a worker, its payload copied, since every task
 *   reads the same sets and rankings; `atOnce`: tasks handed out at a time; `onFirst`: called with the tables, written on
 *   until the run ends, when sets of theirs are still to refine; `onRefined`: after each set size, the tables' numbers written, with the share of
 *   the work that is done (a size's draws take as long as it is large)
 * @returns {Promise<EnrichmentTable[]>} One a column, in their order
 */
export async function runEnrichment({
  columns, library, options, seeds = enrichmentSeeds(options.seed), compute, atOnce, signal = null, onColumn = () => {}, onFirst = () => {}, onRefined = () => {},
}) {
  const operation = FIRST_OPERATION[options.method];
  const payload = FIRST_PAYLOAD[options.method];
  /** @type {EnrichmentTable[]} */
  const tables = new Array(columns.length);
  /** The second stage's tasks: a set size of a column. @type {Array<{at: number, stage: import('./enrichment-steps.js').SecondStage}>} */
  const sizes = [];
  let done = 0;
  await runTasks(columns.map((column, at) => ({ column, at })), async ({ column, at }, stop) => {
    const { table, second } = firstTable(await compute(operation, payload(column, library, options, seeds), { signal: stop, transfer: false })
      .catch(error => { throw saidRefusal(error, { column: column.name }); }));
    tables[at] = table;
    for (const stage of second) sizes.push({ at, stage });
    onColumn(++done, columns.length);
  }, { atOnce, signal });

  if (tables.every(table => table.set.length === 0)) throw noSetInSize(tables, options);
  if (sizes.length === 0) return tables;

  onFirst(tables);
  done = 0;
  // The largest sets of the longest rankings take longest: last, one would hold the run up alone.
  const work = sizes.reduce((sum, { stage }) => sum + stage.size, 0);
  let worked = 0;
  sizes.sort((a, b) => b.stage.size - a.stage.size || b.stage.weights.length - a.stage.weights.length || a.at - b.at);
  await runTasks(sizes, async ({ at, stage }, stop) => {
    takeSecond(tables[at], stage.places, await compute(OperationType.ENRICHMENT_SECOND_DRAWS, secondPayload(tables[at], stage, /** @type {any} */ (options), seeds), { signal: stop, transfer: false }));
    worked += stage.size;
    onRefined(++done, sizes.length, worked / work);
  }, { atOnce, signal });
  return tables;
}
