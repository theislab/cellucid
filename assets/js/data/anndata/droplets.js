/**
 * What a matrix of every droplet of a capture says of its soup
 * (`readDroplets`): the droplets with no cell in them summed gene by gene,
 * and the barcodes of the others; and how many molecules each droplet holds
 * (`readDropletTotals`), by which a person says which of them are cells
 * (`droplet-choice.js`). Such a file holds up to millions of droplets, most
 * with next to nothing in them: its values are read a window at a time and
 * nothing of them is kept but the sums.
 *
 * **However it is stored.** A `DropletMatrix` is a matrix with a droplet a
 * row, read in the order it is stored in: a store's (`storedDroplets`: CSR
 * as Cell Ranger's `.h5` and scanpy write it, CSC, or dense as a loom file),
 * or a MatrixMarket matrix's (`transcode/matrix-market.js`
 * `matrixMarketDroplets`). One whose droplets come one after another is
 * summed in one pass; any other in two, for which droplets are empty is
 * known only at the end of the first.
 *
 * Where the surface proteins were counted too, what they read in droplets
 * without a cell is kept as well (`../library/droplets.js` `CaptureProteins`):
 * a protein's background is told from it (`numerics/dsb-values.js`).
 *
 * **What a file of every droplet is** is told by its values, never by its
 * name (`holdsEveryDroplet`): rows named by barcodes that lie nowhere (no
 * array in `obsm`), whole counts, and most rows with next to nothing.
 *
 * A file may hold several captures (Cell Ranger numbers them after the
 * barcode, a person who joined files writes their names around it): what is
 * around the barcode tells them apart, and each is summed on its own, for
 * each has a soup of its own.
 *
 * @module data/anndata/droplets
 */

import { isAnnDataMatrixDataKind } from '../anndata-value-kinds.js';
import { barcodeOf, NO_BARCODE } from '../barcodes.js';
import { EMPTY_MOST, NEAR_MOST } from '../library/droplets.js';
import { modalityRole } from '../modality-roles.js';
import { isGroup } from '../../formats/store.js';
import { dsbAbove } from '../../numerics/dsb-values.js';
import { formatCount, formatCountOf } from '../../utils/format-units.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';
import { throwIfAborted } from '../../utils/abort.js';
import { child, encodingType, frameIndexNode, storedElement, textArrayOf, valueKind } from './elements.js';
import { loadFrameStructure, readDataFrameIndex, readText } from './dataframe.js';
import { sparseContract } from './sparse.js';
import { readIntegers, readNumbers, readRowSlabs, readStored } from './values.js';
import { LayoutRefusal } from './views/refusal.js';

/** The entries read at a time: 32 MB of a matrix of 8 bytes an entry. A row of more is read alone. */
const WINDOW_ENTRIES = 1 << 22;

/** The names read at a time. */
const NAME_ROWS = 1 << 18;

/** The part of the reading its names are, as its progress says it: a raw file has a hundred times the names of its cells. */
const NAMES_PART = 1 / 2;

/** The droplets whose counts of the proteins are held in one array, in as few bytes a count as the largest of them takes. */
const COUNTED_ROWS = 1024;

/** The column of `var` that holds the genes' identifiers, as every 10x reader names it. */
const IDS = 'gene_ids';

/**
 * The most molecules of a droplet that caught next to nothing. Of a
 * capture's barcodes most hold no more; of cells none does, even counted
 * over some thousand genes, where many have fewer than `EMPTY_MOST`.
 */
const NEXT_TO_NOTHING = 10;

/** The names read to tell whether a matrix's rows are named by barcodes. */
export const NAMES_TOLD_BY = 64;

/** The rows a matrix stored row by row is first looked at by. */
const ROWS_TOLD_BY = 4096;

/** The rows a dense matrix is first looked at by: each is read whole, every gene of it. */
const DENSE_ROWS_TOLD_BY = 64;

/**
 * The most values a row of every droplet stores on average, for a matrix
 * whose rows are read only with the whole of it: some in a hundred hold a
 * cell, of some thousand genes each.
 */
const VALUES_TOLD_BY = 300;

/**
 * Entries of a matrix, in the order they are stored: the first `count` of
 * each array, read during the call only. `genes` is null where they were not
 * asked for; the proteins, where they are, are numbered on after the genes.
 *
 * @callback OnEntries
 * @param {ArrayLike<number>} rows
 * @param {ArrayLike<number>|null} genes
 * @param {ArrayLike<number>} values
 * @param {number} count
 * @returns {void}
 */

/**
 * @typedef {Object} EntriesAsk
 * @property {boolean} genes - Whether each value's gene is asked for
 * @property {boolean} [proteins] - Whether the values of the proteins that lie among the genes' are asked for too
 * @property {((done: number) => void)|null} [onProgress] - Told the part of them read so far, 0 to 1
 * @property {import('../../formats/io/activity.js').ReadActivity|null} [activity] - Which counts what is read
 */

/**
 * The surface proteins counted in the droplets of a matrix.
 *
 * @typedef {Object} DropletProteins
 * @property {number} count
 * @property {() => Promise<{ids: string[], names: string[]}>} readFeatures
 * @property {((onEntries: OnEntries, ask: EntriesAsk) => Promise<void>)|null} readEntries - Every value of them, by their place among
 *   the proteins; null where they lie among the genes' and are read with those (`EntriesAsk`)
 */

/**
 * A matrix with a droplet a row. Its genes are the genes of the capture
 * alone: those of a file that measured proteins too are some of its columns.
 *
 * @typedef {Object} DropletMatrix
 * @property {string} name - The file's, for a refusal
 * @property {number} rows
 * @property {number} genes
 * @property {boolean} ofSlide - Whether its rows are the spots of a slide
 * @property {() => Promise<{ids: string[], names: string[]}>} readGenes - Their identifiers, or their names again where the file gives none
 * @property {(onNames: (names: ArrayLike<unknown>, from: number) => void) => Promise<void>} readNames - The rows' names in order, some at a time
 * @property {(onEntries: OnEntries, ask: EntriesAsk) => Promise<void>} readEntries - Every value of the genes
 * @property {DropletProteins|null} proteins - Null where none were counted
 * @property {() => Promise<boolean>} mayHoldEveryDroplet - Whether it may be of every droplet, by what is read least of it
 */

/**
 * @typedef {Object} DropletsRead
 * @property {string[]} ids - The genes' identifiers, or their names again where the file gives none
 * @property {string[]} names
 * @property {number} droplets - Every row of the file
 * @property {{ids: string[], names: string[]}|null} proteins - The proteins counted beside the genes; null where none were
 * @property {Array<{around: string, droplets: number, molecules: number, sums: Float64Array, barcodes: Uint32Array,
 *   proteins: import('../library/droplets.js').CaptureProteins|null}>} captures -
 *   `around`: what is written around its barcodes, `…-1`; '' where the names hold no barcode
 */

/** Refuse a file that is no matrix of droplets; `why` ends with what to do. */
const refused = (name, why, reason) => new LayoutRefusal(`${name} ${why}`, { reason });

/** Whether a value is a count of molecules. */
const isCount = value => value >= 0 && Number.isInteger(value);

const NOT_COUNTS = 'droplets-not-counts';
const notCounts = name => refused(name, 'holds values that are not counts: open the raw counts of every droplet, as Cell Ranger wrote them.', NOT_COUNTS);

/** Whether more than half of some rows store no more values than an empty droplet has molecules. */
export function mostStoreFew(stored) {
  let few = 0;
  for (let row = 0; row < stored.length; row++) if (stored[row] <= EMPTY_MOST) few++;
  return few > stored.length / 2;
}

/** Whether a matrix that is read only whole may be of every droplet, by the values it stores. */
export const storesFewOnAverage = (entries, rows) => entries <= VALUES_TOLD_BY * rows;

/** Whether each of some names holds a barcode. */
export function namedByBarcodes(names) {
  for (let at = 0; at < names.length; at++) if (barcodeOf(String(names[at])).code === NO_BARCODE) return false;
  return names.length > 0;
}

/** What Space Ranger names the bins of a slide by: their size, row and column, for they have no barcode (Visium HD). */
const SLIDE_BIN = /(^|_)s_\d+um_\d+_\d+/;

/** Whether each of some names is a bin's of a slide. */
export const areBinsOfSlide = names => names.length > 0 && names.every(name => SLIDE_BIN.test(name));

/** How many of the droplets hold nothing, at most next to nothing, and at most what an empty one does. */
function dropletsOfFew(totals) {
  let [none, little, few] = [0, 0, 0];
  for (let row = 0; row < totals.length; row++) {
    const total = totals[row];
    if (total > EMPTY_MOST) continue;
    few++;
    if (total <= NEXT_TO_NOTHING) little++;
    if (total === 0) none++;
  }
  return { none, little, few };
}

/**
 * Whether rows with these molecules are every droplet of a capture: more
 * than half hold next to nothing, and so do a quarter of those that hold
 * anything. The second is what a matrix lacks whose counts were left out for
 * most of its cells: each of those it has is a cell's.
 *
 * @param {Uint32Array} totals
 * @returns {boolean}
 */
export function holdsEveryDroplet(totals) {
  const { none, little } = dropletsOfFew(totals);
  const holding = totals.length - none;
  return holding > 0 && little > totals.length / 2 && little - none >= holding / 4;
}

/**
 * Whether enough of the droplets are empty for the soup to be read from
 * them, and they are droplets at all: of the cells of a filtered file next to
 * none hold as little, and of a slide's spots few do.
 */
function holdsEmptyDroplets(totals) {
  const { little, few } = dropletsOfFew(totals);
  return few >= 0.3 * totals.length && little >= 0.05 * totals.length;
}

/** The windows of whole majors `[first, last)` of about `WINDOW_ENTRIES` entries, by their pointers from `first` on. */
function* majorWindows(pointers, first, last) {
  for (let from = first; from < last;) {
    let to = from + 1;
    while (to < last && pointers[to + 1 - first] - pointers[from - first] <= WINDOW_ENTRIES) to++;
    if (pointers[to - first] > pointers[from - first]) yield /** @type {[number, number]} */ ([from, to]);
    from = to;
  }
}

/** Tell an activity how many bytes some arrays are stored in, once each is known. */
function expectOf(activity, arrays, signal) {
  if (activity == null) return;
  for (const array of arrays) array.storedBytes?.(undefined, { signal }).then(bytes => activity.expect(bytes), () => {});
}

/**
 * A sparse matrix's values, a window of its majors (the rows of a CSR
 * matrix, the genes of a CSC one) after another: the next is read while one
 * is used. `beside`: the columns of the proteins that lie among the genes of
 * each row.
 */
function sparseEntries({ contract, start, genes, beside = null }, { signal }) {
  const { dataArray, indicesArray, indptrArray, shape: [rows, columns] } = contract;
  const byRow = contract.format === 'csr';
  // The other features of a CSR matrix lie among the genes of each row; those of a CSC one are other columns.
  const among = byRow && genes !== columns;
  const [first, last] = byRow ? [0, rows] : [start, start + genes];
  return async (/** @type {OnEntries} */ onEntries, /** @type {EntriesAsk} */ { genes: asked, proteins = false, onProgress = null, activity = null }) => {
    const readOptions = { signal, activity };
    const pointers = await readIntegers(indptrArray, first, last + 1, 'Sparse X indptr', readOptions);
    const minors = asked || among || !byRow;
    expectOf(activity, minors ? [dataArray, indicesArray] : [dataArray], signal);
    const read = ([from, to]) => Promise.all([
      readNumbers(dataArray, pointers[from - first], pointers[to - first], 'Sparse X data', readOptions),
      minors ? readNumbers(indicesArray, pointers[from - first], pointers[to - first], 'Sparse X indices', readOptions) : null,
    ]);
    const windows = [...majorWindows(pointers, first, last)];
    const most = windows.reduce((longest, [from, to]) => Math.max(longest, pointers[to - first] - pointers[from - first]), 0);
    const majorOf = allocateTypedArray(Uint32Array, most, 'The rows of the values read');
    const own = among ? { genes: allocateTypedArray(Uint32Array, most, 'The genes of the values read'), values: allocateTypedArray(Float64Array, most, 'The values read') } : null;
    let next = windows.length === 0 ? null : read(windows[0]);
    for (let window = 0; window < windows.length; window++) {
      const [values, minorOf] = await /** @type {ReturnType<typeof read>} */ (next);
      throwIfAborted(signal);
      next = window + 1 < windows.length ? read(windows[window + 1]) : null;
      // Whoever reads these may stop at this window: a read under way is no failure of its own.
      next?.catch(() => {});
      const [from, to] = windows[window];
      const origin = pointers[from - first];
      for (let major = from; major < to; major++) majorOf.fill(byRow ? major : major - start, pointers[major - first] - origin, pointers[major + 1 - first] - origin);
      if (own !== null) {
        let count = 0;
        for (let entry = 0; entry < values.length; entry++) {
          let gene = minorOf[entry] - start;
          if (gene < 0 || gene >= genes) {
            if (!proteins || beside === null) continue;
            const protein = minorOf[entry] - beside.start;
            if (protein < 0 || protein >= beside.count) continue;
            gene = genes + protein;
          }
          majorOf[count] = majorOf[entry];
          own.genes[count] = gene;
          own.values[count++] = values[entry];
        }
        onEntries(majorOf, own.genes, own.values, count);
      } else if (byRow) {
        onEntries(majorOf, minorOf, values, values.length);
      } else {
        onEntries(/** @type {ArrayLike<number>} */ (minorOf), majorOf, values, values.length);
      }
      onProgress?.((pointers[to - first] - pointers[0]) / (pointers[last - first] - pointers[0]));
    }
  };
}

/** A dense matrix's values that are not 0, some whole rows after others. */
function denseEntries({ matrix, start, genes, rows }, { signal }) {
  const columns = /** @type {[number, number]} */ ([start, start + genes]);
  return async (/** @type {OnEntries} */ onEntries, /** @type {EntriesAsk} */ { onProgress = null, activity = null }) => {
    /** @type {{rows: Uint32Array, genes: Uint32Array, values: Float64Array}|null} */
    let own = null;
    expectOf(activity, [matrix], signal);
    for await (const { values, rowStart, rowEnd } of readRowSlabs(matrix, 0, rows, { columns, signal, activity })) {
      throwIfAborted(signal);
      if (own === null || own.values.length < values.length) {
        own = {
          rows: allocateTypedArray(Uint32Array, values.length, 'The rows of the values read'),
          genes: allocateTypedArray(Uint32Array, values.length, 'The genes of the values read'),
          values: allocateTypedArray(Float64Array, values.length, 'The values read'),
        };
      }
      let count = 0;
      for (let row = rowStart, at = 0; row < rowEnd; row++) {
        for (let gene = 0; gene < genes; gene++, at++) {
          const value = Number(values[at]);
          if (value === 0) continue;
          own.rows[count] = row;
          own.genes[count] = gene;
          own.values[count++] = value;
        }
      }
      onEntries(own.rows, own.genes, own.values, count);
      onProgress?.(rowEnd / rows);
    }
  };
}

/** The values each of a dense matrix's first rows holds. */
async function denseFirstRows({ matrix, start, genes, rows }, readOptions) {
  const stored = allocateTypedArray(Uint32Array, Math.min(rows, DENSE_ROWS_TOLD_BY), 'The values of the first rows');
  for await (const { values, rowStart, rowEnd } of readRowSlabs(matrix, 0, stored.length, { columns: [start, start + genes], ...readOptions })) {
    for (let row = rowStart, at = 0; row < rowEnd; row++) for (let gene = 0; gene < genes; gene++, at++) if (Number(values[at]) !== 0) stored[row]++;
  }
  return stored;
}

/**
 * The numbers a modality of a store holds, a cell a row: its matrix, and the
 * `count` columns from `start` that are its features (the genes and the
 * proteins of one file are a window each of one matrix); null where it holds
 * none.
 */
async function matrixIn(root, format, readOptions) {
  const stored = storedElement(root, 'X');
  if (stored === null) return null;
  const { matrix, start, count } = stored.columnWindow ?? { matrix: stored, start: 0, count: null };
  await matrix.load?.([''], readOptions);
  const sparse = isGroup(matrix);
  if (sparse ? !['csr_matrix', 'csc_matrix'].includes(encodingType(matrix)) : matrix.shape?.length !== 2 || !isAnnDataMatrixDataKind(valueKind(matrix))) return null;
  const contract = sparse ? sparseContract(matrix, format, 'Sparse X') : null;
  const [rows, columns] = contract?.shape ?? matrix.shape;
  return { matrix, contract, start, genes: count ?? columns, rows };
}

/** The identifiers and the names of the `count` features of a modality's `var`: its names again where it gives no identifiers. */
async function readFeatures(frame, count, what, format, readOptions) {
  await loadFrameStructure(frame, readOptions);
  const names = /** @type {string[]} */ ((await readDataFrameIndex(frameIndexNode(frame), format, what, count, true, readOptions)).values);
  const given = frame.has(IDS) && textArrayOf(frame.get(IDS)) !== null ? await readText(frame.get(IDS), IDS, readOptions) : null;
  return { ids: given === null ? names : names.map((name, at) => given[at] ?? name), names };
}

/** The modality of a store that counts surface proteins beside the genes, or null. */
function proteinsIn(root) {
  const name = (Array.isArray(root.modalities) ? root.modalities : []).map(modality => modality.name).find(each => modalityRole(each) === 'proteins');
  return name === undefined || name === root.defaultModality ? null : child(child(root, 'mod'), name);
}

/**
 * The matrix an opened store maps by default, as a matrix with a droplet a
 * row; null where it stores none that is numbers.
 *
 * @param {Object} root - AnnData's root (`openDatasetStore`)
 * @param {{name: string, format: import('./elements.js').AnnDataFormat, ofSlide?: boolean, signal?: AbortSignal|null}} ask -
 *   `ofSlide`: whether what wrote the file says so (`views/tenx-h5.js`)
 * @returns {Promise<DropletMatrix|null>}
 */
export async function storedDroplets(root, { name, format, ofSlide = false, signal = null }) {
  const readOptions = { signal };
  const held = await matrixIn(root, format, readOptions);
  if (held === null) return null;
  const { contract, rows, genes } = held;
  const cells = child(root, 'obs');
  await loadFrameStructure(cells, readOptions);
  const index = textArrayOf(frameIndexNode(cells));
  // Rows of another number than the cells' are a modality's own.
  if (index === null || index.shape[0] !== rows) return null;
  const measured = proteinsIn(root);
  const panel = measured === null ? null : await matrixIn(measured, format, readOptions);
  // Cell Ranger stores both in one matrix by droplet, so a droplet's proteins are in hand with its genes.
  const together = contract?.format === 'csr' && panel?.contract?.dataArray.path === contract.dataArray.path;
  return {
    name, rows, genes,
    ofSlide: ofSlide || cells.has('in_tissue') || (root.has('obsm') && root.get('obsm').has('spatial')),
    readEntries: contract === null ? denseEntries(held, readOptions)
      : sparseEntries({ ...held, contract, beside: together ? { start: panel.start, count: panel.genes } : null }, readOptions),
    readGenes: () => readFeatures(child(root, 'var'), genes, 'Gene names', format, readOptions),
    proteins: panel === null || panel.rows !== rows ? null : {
      count: panel.genes,
      readFeatures: () => readFeatures(child(measured, 'var'), panel.genes, 'Protein names', format, readOptions),
      readEntries: together ? null : panel.contract === null ? denseEntries(panel, readOptions) : sparseEntries({ ...panel, contract: panel.contract }, readOptions),
    },
    async readNames(onNames) {
      for (let from = 0; from < rows; from += NAME_ROWS) {
        onNames(await readStored(index, from, Math.min(rows, from + NAME_ROWS), 'Observation index', readOptions), from);
        throwIfAborted(signal);
      }
    },
    async mayHoldEveryDroplet() {
      if (this.ofSlide || rows === 0 || genes === 0 || (root.has('obsm') && root.get('obsm').keys().length > 0)) return false;
      if (!namedByBarcodes(await readStored(index, 0, Math.min(rows, NAMES_TOLD_BY), 'Observation index', readOptions))) return false;
      if (contract === null) return mostStoreFew(await denseFirstRows(held, readOptions));
      if (contract.format === 'csc') return storesFewOnAverage(contract.dataLength, rows);
      const pointers = await readIntegers(contract.indptrArray, 0, Math.min(rows, ROWS_TOLD_BY) + 1, 'Sparse X indptr', readOptions);
      return mostStoreFew(pointers.subarray(1).map((end, row) => end - pointers[row]));
    },
  };
}

/** Add a value to a droplet's molecules, as many as 32 bits hold. */
const added = (total, value) => Math.min(total + value, 0xffffffff);

/**
 * How many molecules of the genes each droplet holds; refuses a matrix with a
 * value that is no count.
 *
 * @param {DropletMatrix} matrix
 * @param {{activity?: import('../../formats/io/activity.js').ReadActivity|null}} [ask]
 * @returns {Promise<Uint32Array>} By row; a droplet past what 32 bits hold as that
 */
async function totalsOfDroplets(matrix, { activity = null } = {}) {
  const totals = allocateTypedArray(Uint32Array, matrix.rows, 'The molecules of each droplet');
  await matrix.readEntries((rows, _genes, values, count) => {
    for (let entry = 0; entry < count; entry++) {
      const value = values[entry];
      if (!isCount(value)) throw notCounts(matrix.name);
      totals[rows[entry]] = added(totals[rows[entry]], value);
    }
  }, { genes: false, activity });
  return totals;
}

/**
 * How many molecules of the genes each droplet holds, where the rows of a
 * matrix are every droplet of a capture (`holdsEveryDroplet`). Null for any
 * other, told from what is read least: what the file holds, a few names, how
 * many values its first rows store, then the counts.
 *
 * @param {DropletMatrix|null} matrix
 * @param {{counting?: (() => import('../../formats/io/activity.js').ReadActivity|null)|null}} [ask] - `counting`: called once the
 *   counts of the whole file are about to be read, for the activity that says so
 * @returns {Promise<Uint32Array|null>}
 */
export async function readDropletTotals(matrix, { counting = null } = {}) {
  if (matrix === null || !await matrix.mayHoldEveryDroplet()) return null;
  try {
    const totals = await totalsOfDroplets(matrix, { activity: counting?.() ?? null });
    return holdsEveryDroplet(totals) ? totals : null;
  } catch (error) {
    if (error instanceof LayoutRefusal && error.reason === NOT_COUNTS) return null;
    throw error;
  }
}

/**
 * Each droplet's capture and its barcode's code, from its name.
 *
 * @param {DropletMatrix} matrix
 * @param {(done: number) => void} onRead - Told the part of them read so far
 * @returns {Promise<{captureOf: Uint32Array, codes: Uint32Array, around: string[]}>}
 */
async function readBarcodes(matrix, onRead) {
  const captureOf = allocateTypedArray(Uint32Array, matrix.rows, 'The captures of the droplets');
  const codes = allocateTypedArray(Uint32Array, matrix.rows, 'The barcodes of the droplets');
  /** @type {Map<string, number>} */
  const captures = new Map();
  await matrix.readNames((names, from) => {
    for (let at = 0; at < names.length; at++) {
      const name = String(names[at]);
      const { code, start, end } = barcodeOf(name);
      // Droplets with no barcode in their name are of one capture: nothing tells them apart.
      const around = code === NO_BARCODE ? '' : `${name.slice(0, start)}…${name.slice(end)}`;
      let capture = captures.get(around);
      if (capture === undefined) captures.set(around, capture = captures.size);
      captureOf[from + at] = capture;
      codes[from + at] = code;
    }
    onRead((from + names.length) / matrix.rows);
  });
  return { captureOf, codes, around: [...captures.keys()] };
}

/**
 * Rows of `width` counts, each 0 until it is `set`, in any order: held some
 * rows an array, in as few bytes a count as the largest of them takes.
 *
 * @param {number} width
 */
function countRows(width) {
  /** @type {Array<Uint8Array|Uint16Array|Uint32Array>} */
  const held = [];
  const what = 'What a capture\'s proteins read';
  return {
    set(row, column, count) {
      const block = Math.floor(row / COUNTED_ROWS);
      while (held.length <= block) held.push(allocateTypedArray(Uint8Array, COUNTED_ROWS * width, what));
      const bytes = count <= 0xff ? 1 : count <= 0xffff ? 2 : 4;
      if (bytes > held[block].BYTES_PER_ELEMENT) {
        const wider = allocateTypedArray(/** @type {any} */ (bytes === 2 ? Uint16Array : Uint32Array), held[block].length, what);
        wider.set(held[block]);
        held[block] = wider;
      }
      held[block][(row - block * COUNTED_ROWS) * width + column] = count;
    },
    /** Every row of the first `rows`, one after another. */
    done(rows) {
      const bytes = held.reduce((most, each) => Math.max(most, each.BYTES_PER_ELEMENT), 1);
      const all = allocateTypedArray(/** @type {any} */ (bytes === 1 ? Uint8Array : bytes === 2 ? Uint16Array : Uint32Array), rows * width, what);
      for (let block = 0; block < held.length; block++) all.set(held[block].subarray(0, rows * width - block * COUNTED_ROWS * width), block * COUNTED_ROWS * width);
      return all;
    },
  };
}

/** Where a droplet's proteins are not counted: it holds no RNA, or a cell. */
const NOWHERE = 0xffffffff;

/**
 * What the proteins of each capture's droplets read
 * (`../library/droplets.js` `CaptureProteins`): each droplet is opened once,
 * in the order of the rows, by its molecules of RNA, and its values are added
 * where that says.
 *
 * @param {number} count - How many proteins there are
 * @param {{captures: number, captureOf: Uint32Array, codes: Uint32Array}} droplets
 */
function proteinReads(count, { captures, captureOf, codes }) {
  const what = 'What a capture\'s proteins read';
  const own = Array.from({ length: captures }, () => ({
    droplets: new Float64Array(EMPTY_MOST),
    sums: allocateTypedArray(Float64Array, EMPTY_MOST * count, what),
    squares: allocateTypedArray(Float64Array, EMPTY_MOST * count, what),
    near: { barcodes: /** @type {number[]} */ ([]), molecules: /** @type {number[]} */ ([]), counts: countRows(count) },
  }));
  return {
    /** @returns {number} Where the droplet's values are added */
    open(row, molecules) {
      if (molecules === 0 || molecules > NEAR_MOST) return NOWHERE;
      const { droplets, near } = own[captureOf[row]];
      if (molecules <= EMPTY_MOST) {
        droplets[molecules - 1]++;
        return molecules - 1;
      }
      // One no barcode names may be a cell for all anyone can tell.
      if (codes[row] === NO_BARCODE) return NOWHERE;
      near.molecules.push(molecules);
      return EMPTY_MOST + near.barcodes.push(codes[row]) - 1;
    },
    add(row, at, protein, value) {
      if (at === NOWHERE) return;
      const { sums, squares, near } = own[captureOf[row]];
      if (at >= EMPTY_MOST) {
        near.counts.set(at - EMPTY_MOST, protein, value);
        return;
      }
      const above = dsbAbove(value);
      sums[at * count + protein] += above;
      squares[at * count + protein] += above * above;
    },
    /** @returns {import('../library/droplets.js').CaptureProteins} */
    done(capture) {
      const { near: { barcodes, molecules, counts }, ...read } = own[capture];
      return { ...read, near: { barcodes: Uint32Array.from(barcodes), molecules: Uint16Array.from(molecules), counts: counts.done(barcodes.length) } };
    },
  };
}

/**
 * How many molecules each droplet holds, those of the empty ones of each
 * capture by gene, added to `sums`, and what the proteins read.
 *
 * @param {DropletMatrix} matrix
 * @param {{captureOf: Uint32Array, codes: Uint32Array, sums: Float64Array[], onRead: (done: number) => void}} into
 * @returns {Promise<{totals: Uint32Array, proteins: ReturnType<typeof proteinReads>|null}>}
 */
async function readSoup(matrix, { captureOf, codes, sums, onRead }) {
  const { genes: nGenes, proteins: panel } = matrix;
  const totals = allocateTypedArray(Uint32Array, matrix.rows, 'The molecules of each droplet');
  const isEmpty = row => totals[row] > 0 && totals[row] <= EMPTY_MOST;
  const readsOfProteins = () => (panel === null ? null : proteinReads(panel.count, { captures: sums.length, captureOf, codes }));
  // The proteins among the genes' values are read with them, those of a matrix of their own after it.
  const together = panel !== null && panel.readEntries === null;
  const own = together ? null : panel?.readEntries ?? null;
  let proteins = readsOfProteins();
  // The values of the droplet being read, kept until it is known how many molecules it holds: of the genes while it may be
  // empty, where each is a molecule at least.
  const genesHeld = new Uint32Array(EMPTY_MOST);
  const valuesHeld = new Float64Array(EMPTY_MOST);
  const proteinsHeld = { at: /** @type {number[]} */ ([]), values: /** @type {number[]} */ ([]), count: 0 };
  let [last, held, inOrder] = [-1, 0, true];
  const close = () => {
    if (last < 0) return;
    if (isEmpty(last)) {
      const into = sums[captureOf[last]];
      for (let at = 0; at < held; at++) into[genesHeld[at]] += valuesHeld[at];
    }
    if (!together) return;
    const at = proteins.open(last, totals[last]);
    for (let entry = 0; entry < proteinsHeld.count; entry++) proteins.add(last, at, proteinsHeld.at[entry], proteinsHeld.values[entry]);
  };
  const part = own === null ? 1 : 1 / 2;
  await matrix.readEntries((rows, genes, values, count) => {
    for (let entry = 0; entry < count; entry++) {
      const value = values[entry];
      if (!isCount(value)) throw notCounts(matrix.name);
      if (value === 0) continue;
      const row = rows[entry];
      const gene = genes[entry];
      if (gene < nGenes) totals[row] = added(totals[row], value);
      if (!inOrder) continue;
      if (row < last) {
        inOrder = false;
        continue;
      }
      if (row > last) {
        close();
        last = row;
        held = 0;
        proteinsHeld.count = 0;
      }
      if (gene >= nGenes) {
        proteinsHeld.at[proteinsHeld.count] = gene - nGenes;
        proteinsHeld.values[proteinsHeld.count++] = value;
        continue;
      }
      if (held === EMPTY_MOST) continue;
      genesHeld[held] = gene;
      valuesHeld[held++] = value;
    }
  }, { genes: true, proteins: together, onProgress: done => onRead(part * (inOrder ? done : done / 2)) });
  if (inOrder) close();
  if (inOrder && own === null) return { totals, proteins };
  // How many molecules each droplet holds is known now.
  proteins = readsOfProteins();
  const placeOf = proteins === null ? null : allocateTypedArray(Uint32Array, matrix.rows, 'Where each droplet\'s proteins are counted');
  if (placeOf !== null) for (let row = 0; row < matrix.rows; row++) placeOf[row] = proteins.open(row, totals[row]);
  if (!inOrder) {
    for (const into of sums) into.fill(0);
    await matrix.readEntries((rows, genes, values, count) => {
      for (let entry = 0; entry < count; entry++) {
        const row = rows[entry];
        if (genes[entry] >= nGenes) {
          if (values[entry] !== 0) proteins.add(row, placeOf[row], genes[entry] - nGenes, values[entry]);
        } else if (isEmpty(row)) {
          sums[captureOf[row]][genes[entry]] += values[entry];
        }
      }
    }, { genes: true, proteins: together, onProgress: done => onRead(part * ((1 + done) / 2)) });
  }
  if (own !== null) {
    await own((rows, at, values, count) => {
      for (let entry = 0; entry < count; entry++) {
        if (!isCount(values[entry])) throw notCounts(matrix.name);
        if (values[entry] !== 0) proteins.add(rows[entry], placeOf[rows[entry]], at[entry], values[entry]);
      }
    }, { genes: true, onProgress: done => onRead(part * (1 + done)) });
  }
  return { totals, proteins };
}

/**
 * Read the droplets of a matrix.
 *
 * @param {DropletMatrix|null} matrix
 * @param {{name: string, onProgress?: ((done: number) => void)|null}} ask - `name`: the file's, for a refusal; `onProgress`: told the
 *   part of the file read so far, 0 to 1
 * @returns {Promise<DropletsRead>}
 */
export async function readDroplets(matrix, { name, onProgress = null }) {
  if (matrix === null) throw refused(name, 'holds no matrix: open the raw_feature_bc_matrix.h5 or raw_feature_bc_matrix folder Cell Ranger wrote.', 'droplets-no-matrix');
  if (matrix.ofSlide) {
    throw refused(name, 'is of a slide: its barcodes are spots, and one beside the tissue holds RNA that spread from it, not what floats around the cells of a droplet run. Without raw droplets, ambient RNA is told from the clusters.', 'droplets-of-slide');
  }
  const { ids, names } = await matrix.readGenes();
  const features = matrix.proteins === null ? null : await matrix.proteins.readFeatures();
  const { captureOf, codes, around } = await readBarcodes(matrix, done => onProgress?.(NAMES_PART * done));
  const sums = around.map(() => allocateTypedArray(Float64Array, matrix.genes, 'A capture\'s molecules by gene'));
  const { totals, proteins } = await readSoup(matrix, { captureOf, codes, sums, onRead: done => onProgress?.(NAMES_PART + (1 - NAMES_PART) * done) });
  if (!holdsEmptyDroplets(totals)) {
    const { none, few } = dropletsOfFew(totals);
    throw refused(name, `holds ${formatCountOf(matrix.rows, 'barcode')}, ${few === none ? 'none' : formatCount(few - none)} of them with 1 to ${EMPTY_MOST} molecules, and of a run's raw droplets most have as few: it lists cells alone, or a slide's spots. Open the raw file, which holds every droplet (raw_feature_bc_matrix).`, 'droplets-few-empty');
  }
  const captures = around.map((each, capture) => ({ around: each, droplets: 0, molecules: 0, sums: sums[capture], others: /** @type {number[]} */ ([]), proteins: proteins?.done(capture) ?? null }));
  for (let row = 0; row < matrix.rows; row++) {
    const total = totals[row];
    if (total === 0) continue;
    const capture = captures[captureOf[row]];
    if (total <= EMPTY_MOST) {
      capture.droplets++;
      capture.molecules += total;
    } else if (codes[row] !== NO_BARCODE) {
      capture.others.push(codes[row]);
    }
  }
  return {
    ids, names, proteins: features, droplets: matrix.rows,
    captures: captures.filter(({ droplets }) => droplets > 0).map(({ others, ...capture }) => ({ ...capture, barcodes: Uint32Array.from(others).sort() })),
  };
}
