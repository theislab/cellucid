/**
 * @fileoverview Each open cell's library size (its total count): the `t` of
 * the expression transform's normalization (`data/expression-transform.js`).
 *
 * A cell's total is of the whole cell, every gene of it. Where it comes
 * from is one rule (`totalsSourceOf`), the same for whatever cells the
 * totals are taken over:
 *
 * - from the file when it records it, for the matrix the data mapping maps.
 *   First the obs field the file names (`uns['cellucid']['totalCounts']`,
 *   written by `prepare()` / `cellucid_prepare()`: `over` says whether it is
 *   the total over all genes, over the source's gene panel or over the genes
 *   stored), then a continuous obs field named like a cell's total count of
 *   the matrix's modality (`candidates`, best-ranked first:
 *   `app/utils/field-roles.js` `librarySizeFields`), the first that agrees
 *   with the matrix. A name decides nothing: a field is the cells' total
 *   only where each cell has one and no cell's genes add up to more
 *   (`anndata/reader/named-totals.js`, a few cells or genes read); one that
 *   is refused is said with the source taken (`refused`). What the
 *   file names is its word and stands. One obs column, no pass over the genes;
 * - else one pass over the matrix: every gene of it read once, each cell's
 *   values summed (scanpy's `normalize_total` sums `X` the same way) by the
 *   matrix pass's per-cell sum (`numerics/pass/sums.js`: float64, ascending
 *   gene), the additions every computation that sums a cell makes. The genes are
 *   read as their non-zero entries, a batch at a time: as many as half the
 *   `analysis` share holds at a gene's densest (8 bytes an entry of every
 *   cell read), the reads of a batch asked for at once so the fetch
 *   scheduler keeps the link as busy as it carries. Only the open cells
 *   genes are read for are summed (`readTo`, the gene sample's): a cell past
 *   them has no total (NaN).
 *
 * A cell that holds a value of some genes and none (NaN) of others, as an
 * outer join of two datasets leaves it, has no summed total: the genes it
 * holds are not its library, and a factor made of them would scale its
 * values wrongly without a sign. The sum is refused
 * (`cell-totals-missing-values`) as soon as a batch shows such a cell, and
 * the cell is kept, so no later ask reads the genes again to learn it. A cell
 * with no value of any gene (one a modality did not measure) has nothing to
 * scale, and stops nobody.
 *
 * **Of a matrix of proteins** (`clr`), a cell's size is what its centered log
 * ratio divides by (`numerics/expression-values.js` `clrSize`: the
 * exponential of the mean of `ln(1 + x)` over the matrix's proteins), made by
 * the same pass from each value's logarithm; no obs field holds it.
 *
 * Each cell's factor (`numerics/expression-values.js` `cellFactor`) is made
 * from the totals for a target sum when asked (`factorsOf`), and kept with
 * them.
 *
 * The sizes are kept with what they are of (`holder`: the mapped matrix's
 * lineage, which the open cells grown or cut in place keep, or another
 * matrix opened) and shared by every asker while they are computed
 * (`SharedWorks`); the pass stops when every asker has withdrawn. Cells
 * added later (the open cells grown, genes read for more of them) are
 * totaled on their own (`rows`): their obs rows, or every gene in those
 * cells only (`readGenesInCells`), never the whole pass again.
 *
 * @module data/library-sizes
 */

import { SharedWorks, throwIfAborted } from '../utils/abort.js';
import { cellFactorsInto, clrSize } from '../numerics/expression-values.js';
import { firstAtOrAfter } from '../numerics/pass/blocks.js';
import { addGeneToCells, addLogsToCells } from '../numerics/pass/sums.js';
import { totalsWords } from './expression-words.js';
import { residencyBudgetBytes } from './memory-budget.js';
import { allocateTypedArray } from '../utils/large-arrays.js';
import { createListenerSet } from '../utils/listener-set.js';
import { yieldToMacrotask } from '../utils/yield-macrotask.js';

/**
 * @typedef {Object} LibrarySizes
 * @property {Float64Array} totals - Each open cell's total (NaN: none), or what its centered log ratio divides by
 * @property {string|null} field - The obs field they were read from, or null when summed over the matrix
 * @property {'all genes'|'source panel'|'stored genes'|null} over - What the obs field covers, as the file says; null when it does not say
 * @property {number} genes - The genes summed (0 from an obs field)
 * @property {number} readTo - The open cells with a total: `[0, readTo)`
 * @property {ReadonlyArray<RefusedTotals>} refused - The obs fields named like a total that are not the cells'
 * @property {string} source - Where they came from, in words
 */

/**
 * @typedef {import('./anndata/reader/named-totals.js').TotalsAgreement} TotalsAgreement
 * @typedef {Readonly<{key: string, why: 'missing'|'short', cells: number, of: number}>} RefusedTotals - An obs field
 *   named like the cells' totals that is not theirs, and what says so (`TotalsAgreement`)
 */

/**
 * How far a pass over the genes is: the genes summed, of how many.
 * @callback GenesSummed
 * @param {number} done
 * @param {number} of
 */

/** @type {WeakMap<object, {works: SharedWorks, watchers: Map<string, import('../utils/listener-set.js').ListenerSet<Parameters<GenesSummed>>>, last: LibrarySizes|null, partialCell: number|null}>} */
const kept = new WeakMap();

function keptOf(holder) {
  let entry = kept.get(holder);
  if (entry === undefined) {
    entry = { works: new SharedWorks({ keep: true }), watchers: new Map(), last: null, partialCell: null };
    kept.set(holder, entry);
  }
  return entry;
}

/**
 * @typedef {Readonly<{source: 'stored', key: string, over: 'all genes'|'source panel'|'stored genes'|null, refused: ReadonlyArray<RefusedTotals>}>
 *   | Readonly<{source: 'summed', refused: ReadonlyArray<RefusedTotals>}>} TotalsSource
 */

/**
 * The obs fields that may hold a matrix's cells' totals, in the order they
 * are tried: the field the file names, then the fields that are only named
 * like a total (`candidates`, `named`), each once. None for a matrix the data mapping does not
 * map: the file's record and a field's name describe the cells' totals of
 * the matrix shown (`X`, or what the person mapped), and another matrix
 * of the file (a counts layer beside a normalized `X`, `raw.X` beside a
 * gene-filtered `X`) may have other totals than any of them, so its own are
 * summed. Of counts without their ambient RNA, their own column alone,
 * mapped or not: every other total the file holds is of the counts with it.
 *
 * @param {{mapped: boolean, ownTotals?: string|null}} matrix - Whether it is the matrix the data mapping maps, and of
 *   counts without their ambient RNA the field of their cells' totals (`anndata/corrected-layers.js`)
 * @param {{stored: {field: string, over: 'all genes'|'source panel'|'stored genes'}|null, candidates: string[]}} fields
 * @returns {Array<{key: string, over: 'all genes'|'source panel'|'stored genes'|null, named: boolean}>}
 */
export function totalsFieldsOf(matrix, { stored, candidates }) {
  if ((matrix?.ownTotals ?? null) !== null) return [{ key: matrix.ownTotals, over: null, named: false }];
  if (matrix?.mapped !== true) return [];
  const fields = stored === null ? [] : [{ key: stored.field, over: stored.over, named: false }];
  for (const key of candidates) if (!fields.some(field => field.key === key)) fields.push({ key, over: null, named: true });
  return fields;
}

/**
 * A field named like the cells' totals that is not them, with what the file answered.
 *
 * @param {string} key
 * @param {Extract<TotalsAgreement, {agrees: false}>} answer
 * @returns {RefusedTotals}
 */
export const refusedTotals = (key, { why, cells, of }) => Object.freeze({ key, why, cells, of });

/** Whether a column looked through is one of totals (`areTotals`). @type {WeakMap<ArrayLike<number>, boolean>} */
const foundTotals = new WeakMap();

/**
 * Whether every value of a column is a cell's total: finite, and 0 or more.
 * A column with a gap is no source of totals: a cell without one has no
 * factor, and its values would be lost to whatever divides by it.
 *
 * A column is looked through once, however many genes are drawn over it: the
 * answer stays with the array, which is replaced where a value changes and
 * never written in (`column-forms.js`).
 *
 * @param {ArrayLike<number>} values - Over the cells the totals are taken for
 * @returns {boolean}
 */
export function areTotals(values) {
  let are = foundTotals.get(values);
  if (are === undefined) {
    are = true;
    for (let cell = 0; are && cell < values.length; cell++) {
      const total = values[cell];
      are = Number.isFinite(total) && total >= 0;
    }
    foundTotals.set(values, are);
  }
  return are;
}

/**
 * Where a matrix's cells' totals come from: the first field of
 * `totalsFieldsOf` that `holds` (`areTotals` over the cells the totals are
 * taken for) and, where it is only named like a total, `agrees` with the matrix; else
 * the sum of the matrix's genes. `refused`: the names passed over because
 * they do not agree.
 *
 * @param {{mapped: boolean, ownTotals?: string|null}} matrix - As `totalsFieldsOf` takes it
 * @param {{stored: {field: string, over: 'all genes'|'source panel'|'stored genes'}|null, candidates: string[],
 *   holds: (key: string, named: boolean) => boolean|Promise<boolean>, agrees: (key: string) => Promise<TotalsAgreement>}} options
 * @returns {Promise<TotalsSource>}
 */
export async function totalsSourceOf(matrix, { stored, candidates, holds, agrees }) {
  /** @type {RefusedTotals[]} */
  const refused = [];
  for (const { key, over, named } of totalsFieldsOf(matrix, { stored, candidates })) {
    const answer = named ? await agrees(key) : null;
    if (answer?.agrees === false) refused.push(refusedTotals(key, answer));
    else if (await holds(key, named)) return Object.freeze({ source: 'stored', key, over, refused: Object.freeze(refused) });
  }
  return Object.freeze({ source: 'summed', refused: Object.freeze(refused) });
}

/**
 * The library sizes of an obs field, or null when a value of an open cell
 * read is not a total (missing, negative, not finite).
 *
 * @param {ArrayLike<number>|null} values
 * @param {number} pointCount
 * @returns {Float64Array|null}
 */
export function totalsOfObsField(values, pointCount) {
  if (values === null || values === undefined || values.length !== pointCount || !areTotals(values)) return null;
  const totals = allocateTypedArray(Float64Array, pointCount, 'The cells\' totals');
  totals.set(values);
  return totals;
}

/** Refuse the totals of a matrix whose open cell `cell` holds a value of some of its genes and none of others. */
function refusePartialCell(cell, matrixLabel, clr) {
  if (clr) {
    return Object.assign(new RangeError(`Some cells have no value (NaN) for some proteins of ${matrixLabel}, so the mean their CLR divides by is not known: read the values as stored.`), { code: 'cell-totals-missing-values', partialCell: cell });
  }
  return Object.assign(new RangeError(`Some cells have no value (NaN) for some genes of ${matrixLabel}, so their genes do not add up to their total counts and they cannot be normalized: read the values as stored, or give the file an obs column of each cell's total count (total_counts).`), { code: 'cell-totals-missing-values', partialCell: cell });
}

/**
 * How many genes each cell holds no finite value of, counted as its total is
 * summed. A matrix with a value everywhere allocates nothing.
 */
class MissingGenes {
  /** @param {number} cells */
  constructor(cells) {
    this._cells = cells;
    /** @type {Uint32Array|null} */
    this._missing = null;
  }

  /** A gene's entries `[from, to)`, some of which hold no finite value. */
  note(positions, values, from, to) {
    this._missing ??= allocateTypedArray(Uint32Array, this._cells, 'The genes each cell has no value of');
    for (let e = from; e < to; e++) if (!Number.isFinite(values[e])) this._missing[positions[e]]++;
  }

  /** The first cell that holds a value of some of the `genes` summed and none of others, or -1. */
  firstPartial(genes) {
    return this._missing === null ? -1 : this._missing.findIndex(missing => missing > 0 && missing < genes);
  }
}

/**
 * Add a gene's values to each cell's total, its cells `[0, readTo)` only:
 * its entries, or a dense column through `cells` (`cells[p] = p`, at least
 * `readTo` long). A value that is not finite adds nothing and is told to
 * `missing`.
 *
 * @param {Float64Array} totals
 * @param {ArrayLike<number>|{length: number, indices: Uint32Array, values: ArrayLike<number>}} column
 * @param {number} readTo
 * @param {() => Uint32Array} cells - The positions `0 … readTo - 1`, made once a pass
 * @param {MissingGenes} missing
 * @param {typeof addGeneToCells} add - What is added of a value: itself, or its logarithm
 * @returns {number} The entries walked
 */
function addColumnToTotals(totals, column, readTo, cells, missing, add) {
  const dense = ArrayBuffer.isView(column) || Array.isArray(column);
  const positions = dense ? cells() : column.indices;
  const values = dense ? column : column.values;
  const to = dense ? Math.min(readTo, column.length) : firstAtOrAfter(positions, 0, positions.length, readTo);
  if (add(totals, null, positions, values, 0, to) > 0) missing.note(positions, values, 0, to);
  return to;
}

/** Bytes a gene's sparse entry holds at most: its cell (4) and its value (4). */
const ENTRY_BYTES = 8;

/**
 * The genes one batch of the pass reads: as many as half the `analysis`
 * share holds at a gene's densest over the cells read.
 *
 * @param {number} cells
 * @param {number} [budgetBytes]
 * @returns {number}
 */
function genesPerBatch(cells, budgetBytes = residencyBudgetBytes('analysis')) {
  return Math.max(1, Math.floor(budgetBytes / 2 / Math.max(1, cells * ENTRY_BYTES)));
}

/** The entries added between two turns of the page: some milliseconds of additions, so a pass over a matrix blocks nothing. */
const ENTRIES_A_TURN = 2 ** 21;

/** The page's turn; the pass ends here when nobody waits for it any more. */
async function nextTurn(signal) {
  await yieldToMacrotask();
  throwIfAborted(signal);
}

/** What is added of each value to its cell: itself, or its logarithm for a centered log ratio. */
const adderOf = clr => (clr ? addLogsToCells : addGeneToCells);

/** The sums of cells `[from, to)` made the sizes they are of: a total itself, or what a centered log ratio divides by. */
function sizesOfSums(sums, from, to, genes, clr) {
  if (clr) for (let cell = from; cell < to; cell++) sums[cell] = clrSize(sums[cell], genes);
  return sums;
}

function finished({ totals, field, over, genes, readTo, refused, matrixLabel, clr }) {
  return Object.freeze({
    totals,
    field,
    over,
    genes,
    readTo,
    refused,
    source: totalsWords({ field, over, genes, matrixLabel, clr, refused }),
  });
}

/**
 * Each gene of the matrix summed over cells `cells` (open positions), a
 * batch of genes at a time.
 * @private
 */
async function sumGenesInCells({ cells, geneCount, readGenesInCells, matrixLabel, clr, signal, onGenes = null }) {
  const add = adderOf(clr);
  const missing = new MissingGenes(cells.length);
  const totals = allocateTypedArray(Float64Array, cells.length, 'The cells\' totals');
  const batch = genesPerBatch(cells.length);
  onGenes?.(0, geneCount);
  for (let first = 0; first < geneCount; first += batch) {
    const genes = [];
    for (let gene = first; gene < Math.min(geneCount, first + batch); gene++) genes.push(gene);
    const block = await readGenesInCells(genes, cells, signal);
    throwIfAborted(signal);
    // A block's entries in gene order, each at its cell's position.
    const positions = block.cellIndex ?? block.positions;
    for (let from = 0, to; from < block.values.length; from = to) {
      to = Math.min(block.values.length, from + ENTRIES_A_TURN);
      if (add(totals, null, positions, block.values, from, to) > 0) missing.note(positions, block.values, from, to);
      if (to < block.values.length) await nextTurn(signal);
    }
    const partial = missing.firstPartial(first + genes.length);
    if (partial >= 0) throw refusePartialCell(cells[partial], matrixLabel, clr);
    onGenes?.(first + genes.length, geneCount);
  }
  return sizesOfSums(totals, 0, totals.length, geneCount, clr);
}

function cellRange(from, to) {
  const cells = allocateTypedArray(Uint32Array, Math.max(0, to - from), 'The cells added');
  for (let k = 0; k < cells.length; k++) cells[k] = from + k;
  return cells;
}

/**
 * Each open cell's library size.
 *
 * @param {Object} options
 * @param {object|Function} options.holder - What the sizes are of (kept with it)
 * @param {boolean} options.mapped - Whether the matrix is the one the data mapping maps (`totalsFieldsOf`)
 * @param {string|null} [options.ownTotals] - Of counts without their ambient RNA, the field of their cells' totals (`totalsFieldsOf`)
 * @param {number} options.pointCount - The open cells
 * @param {number} options.readTo - The open cells genes are read for
 * @param {string} options.matrixLabel - The matrix as results name it
 * @param {boolean} [options.clr] - What the centered log ratio of a matrix of proteins divides by, in place of totals
 * @param {{field: string, over: 'all genes'|'source panel'|'stored genes'}|null} [options.stored] -
 *   The obs field the file names as its cells' totals (`uns['cellucid']['totalCounts']`)
 * @param {string[]} options.candidates - The continuous obs fields named like a total, best first
 * @param {(key: string, signal: AbortSignal) => Promise<ArrayLike<number>|null>} options.readObs -
 *   An obs field's values on every open cell
 * @param {(key: string, signal: AbortSignal) => Promise<TotalsAgreement>} options.agrees -
 *   Whether a field of `candidates` agrees with the matrix (`totalsSourceOf`)
 * @param {number} options.geneCount - The genes of the matrix
 * @param {(gene: number, signal: AbortSignal) => Promise<ArrayLike<number>|{length: number, indices: Uint32Array, values: ArrayLike<number>}>} options.readGene -
 *   One gene's values in the open cells, by its position in the matrix
 * @param {((genes: number[], cells: Uint32Array, signal: AbortSignal) => Promise<{cellIndex: ArrayLike<number>, values: ArrayLike<number>}>)|null} [options.readGenesInCells] -
 *   Some genes in some cells (a block): cells added since totals were kept are summed with it
 * @param {AbortSignal|null} [options.signal] - This asker's
 * @param {GenesSummed|null} [options.onGenes] - Told how far the pass over the genes is, whoever
 *   started it; never called where an obs field or kept sizes answer
 * @returns {Promise<LibrarySizes>}
 */
export function cellLibrarySizes({
  holder, mapped, ownTotals = null, pointCount, readTo, matrixLabel, stored = null, candidates, readObs, agrees, geneCount, readGene,
  readGenesInCells = null, clr = false, signal = null, onGenes = null,
}) {
  if (typeof mapped !== 'boolean') throw new TypeError('Library sizes say whether their matrix is the one mapped');
  if (holder === null || (typeof holder !== 'object' && typeof holder !== 'function')) {
    throw new TypeError('Library sizes are kept with the matrix they are of');
  }
  if (!Number.isSafeInteger(pointCount) || pointCount < 0 || !Number.isSafeInteger(readTo) || readTo < 0 || readTo > pointCount) {
    throw new RangeError('Library sizes are of the open cells, read for a prefix of them');
  }
  const entry = keptOf(holder);
  const key = JSON.stringify([pointCount, readTo]);
  const watchers = entry.watchers.get(key) ?? createListenerSet('the sum of the cells\' totals');
  entry.watchers.set(key, watchers);
  const asked = entry.works.run(key, async ({ signal: work }) => {
    const sizes = await computeSizes({
      previous: entry.last, partialCell: entry.partialCell, mapped, ownTotals, pointCount, readTo, matrixLabel, stored, candidates, readObs, agrees, geneCount, readGene, readGenesInCells, clr, signal: work,
      onGenes: watchers.notify,
    }).catch(error => {
      if (error?.code === 'cell-totals-missing-values') entry.partialCell = error.partialCell;
      throw error;
    });
    entry.last = sizes;
    return sizes;
  }, { signal });
  if (onGenes === null) return asked;
  return asked.finally(watchers.add(onGenes));
}

async function computeSizes({ previous, partialCell, mapped, ownTotals, pointCount, readTo, matrixLabel, stored, candidates, readObs, agrees, geneCount, readGene, readGenesInCells, clr, signal, onGenes }) {
  let refused = previous?.refused ?? Object.freeze([]);
  if (!clr && (previous === null || previous.field !== null)) {
    // An obs field (`totalsSourceOf`), each read once; the field kept sizes
    // came from first, so a matrix keeps its source while it holds.
    /** @type {Map<string, Float64Array|null>} */
    const read = new Map();
    const holds = async key => {
      if (!read.has(key)) {
        read.set(key, totalsOfObsField(await readObs(key, signal), pointCount));
        throwIfAborted(signal);
      }
      return read.get(key) !== null;
    };
    if (previous !== null && await holds(previous.field)) {
      return finished({ totals: read.get(previous.field), field: previous.field, over: previous.over, genes: 0, readTo, refused, matrixLabel, clr });
    }
    const source = await totalsSourceOf({ mapped, ownTotals }, { stored, candidates, holds, agrees: key => agrees(key, signal) });
    throwIfAborted(signal);
    refused = source.refused;
    if (source.source === 'stored') {
      return finished({ totals: read.get(source.key), field: source.key, over: source.over, genes: 0, readTo, refused, matrixLabel, clr });
    }
  }
  if (partialCell !== null && partialCell < readTo) throw refusePartialCell(partialCell, matrixLabel, clr);
  // Genes are read for no cell yet (a matrix still being read): nothing to
  // sum. The cells are summed when they are added.
  if (readTo === 0) return finished({ totals: allocateTypedArray(Float64Array, pointCount, 'The cells\' totals').fill(NaN), field: null, over: null, genes: geneCount, readTo, refused, matrixLabel, clr });
  // Summed over the matrix: the cells already totaled kept (the open
  // cells grown or cut in place keep their positions), the others summed
  // in those cells only when the source reads cell subsets.
  const totals = allocateTypedArray(Float64Array, pointCount, 'The cells\' totals');
  totals.fill(NaN, readTo);
  const known = previous === null || previous.field !== null ? 0 : Math.min(previous.readTo, readTo, previous.totals.length);
  if (known > 0 && readGenesInCells !== null) {
    totals.set(previous.totals.subarray(0, known));
    if (readTo > known) totals.set(await sumGenesInCells({ cells: cellRange(known, readTo), geneCount, readGenesInCells, matrixLabel, clr, signal, onGenes }), known);
    return finished({ totals, field: null, over: null, genes: geneCount, readTo, refused, matrixLabel, clr });
  }
  totals.fill(0, 0, readTo);
  const batch = genesPerBatch(readTo);
  const missing = new MissingGenes(readTo);
  /** @type {Uint32Array|null} */
  let positions = null;
  const cells = () => (positions ??= cellRange(0, readTo));
  let read = 0;
  onGenes(0, geneCount);
  for (let first = 0; first < geneCount; first += batch) {
    const genes = [];
    for (let gene = first; gene < Math.min(geneCount, first + batch); gene++) genes.push(gene);
    const columns = await Promise.all(genes.map(async gene => {
      const column = await readGene(gene, signal);
      onGenes(++read, geneCount);
      return column;
    }));
    throwIfAborted(signal);
    let added = 0;
    for (const column of columns) {
      if (added >= ENTRIES_A_TURN) {
        await nextTurn(signal);
        added = 0;
      }
      added += addColumnToTotals(totals, column, readTo, cells, missing, adderOf(clr));
    }
    const partial = missing.firstPartial(first + genes.length);
    if (partial >= 0) throw refusePartialCell(partial, matrixLabel, clr);
  }
  sizesOfSums(totals, 0, readTo, geneCount, clr);
  return finished({ totals, field: null, over: null, genes: geneCount, readTo, refused, matrixLabel, clr });
}

/**
 * The totals of open cells `[from, to)` the kept sizes do not cover yet (a
 * gene read for cells added to the open cells, or to the cells genes are
 * read for), in the same way as the sizes: their rows of the obs field, or
 * every gene summed in those cells. Kept with the sizes, so the next ask
 * reads only what is new.
 *
 * @param {Object} options
 * @param {object|Function} options.holder
 * @param {LibrarySizes} options.sizes - The sizes kept so far
 * @param {number} options.from
 * @param {number} options.to
 * @param {(field: string, from: number, to: number, signal: AbortSignal|null) => Promise<ArrayLike<number>>} options.readObsRows
 * @param {number} options.geneCount
 * @param {(genes: number[], cells: Uint32Array, signal: AbortSignal|null) => Promise<{cellIndex: ArrayLike<number>, values: ArrayLike<number>}>} options.readGenesInCells
 * @param {string} options.matrixLabel
 * @param {boolean} [options.clr] - As the sizes kept so far
 * @param {AbortSignal|null} [options.signal]
 * @returns {Promise<Float64Array>} One total a row
 */
export async function rowLibrarySizes({ holder, sizes, from, to, readObsRows, geneCount, readGenesInCells, matrixLabel, clr = false, signal = null }) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from) {
    throw new RangeError('Library sizes of rows are of a range of open cells');
  }
  let rows;
  if (sizes.field !== null) {
    const values = await readObsRows(sizes.field, from, to, signal);
    rows = totalsOfObsField(values, to - from);
    if (rows === null) throw new Error(`obs['${sizes.field}'] holds a value that is not a cell's total among the cells added`);
  } else {
    rows = await sumGenesInCells({ cells: cellRange(from, to), geneCount, readGenesInCells, matrixLabel, clr, signal });
  }
  throwIfAborted(signal);
  // Kept: the sizes now reach `to` when the rows follow on from them.
  const entry = keptOf(holder);
  if (entry.last === sizes && from <= sizes.readTo && to > sizes.readTo) {
    const totals = allocateTypedArray(Float64Array, Math.max(to, sizes.totals.length), 'The cells\' totals');
    totals.fill(NaN);
    totals.set(sizes.totals.subarray(0, sizes.readTo));
    totals.set(rows, from);
    entry.last = finished({ totals, field: sizes.field, over: sizes.over, genes: sizes.genes, readTo: to, refused: sizes.refused, matrixLabel, clr });
  }
  return rows;
}

/** The sizes last computed for `holder` (any cells), or null. */
export function keptLibrarySizes(holder) {
  return kept.get(holder)?.last ?? null;
}

/** @type {WeakMap<LibrarySizes, Map<number, Float32Array>>} */
const keptFactors = new WeakMap();

/**
 * Each open cell's factor `fround(sum / total)` of `sizes`
 * (`numerics/expression-values.js` `cellFactor`: 0 for a total of 0, NaN
 * for none), made once for each sizes and target sum and kept with them, so
 * every reader of one run's values holds the same array.
 *
 * @param {LibrarySizes} sizes
 * @param {number} sum - The common total each cell is scaled to
 * @returns {Float32Array}
 */
export function factorsOf(sizes, sum) {
  let bySum = keptFactors.get(sizes);
  if (bySum === undefined) {
    bySum = new Map();
    keptFactors.set(sizes, bySum);
  }
  let factors = bySum.get(sum);
  if (factors === undefined) {
    factors = cellFactorsInto(sizes.totals, sum, allocateTypedArray(Float32Array, sizes.totals.length, 'The cells\' factors'));
    bySum.set(sum, factors);
  }
  return factors;
}
