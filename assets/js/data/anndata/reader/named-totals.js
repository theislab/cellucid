/**
 * Whether an obs column named like the cells' total counts is their total
 * in one matrix, asked of the file.
 *
 * A name says what a column was called, not what it counts: a CRISPR screen's
 * `UMI count` is the guide barcode's, beside cells of 200 times as many, and
 * values divided by it are wrong for every cell without a sign. What a total
 * cannot be is less than its part, so a column is the matrix's total only
 * where
 * - every cell of the file (of a modality: every cell it measured) has a
 *   finite value of 0 or more in it, and
 * - no cell looked at has genes that add up to more than its value, by the
 *   room the packages leave a file's own `total_counts`
 *   (`prepare(total_counts=…)`, `cellucid_prepare(total_counts = )`).
 *   A larger value is a total: genes were left out of the matrix after it was
 *   taken.
 *
 * What is looked at is some megabytes of a matrix, however large it is:
 * - stored by cells (CSR, dense): every gene of some hundred cells, in runs
 *   spread evenly over the open cells, of fewer runs where their stored chunks
 *   are large. A column of another kind is wrong in many cells, most often in
 *   nearly all, so they say it;
 * - stored by genes (CSC, dense in strips of a few genes): every open cell, over the genes most
 *   cells hold (of strips, over some spread evenly). Their sum is less than the
 *   cell's, so a column refused is refused for certain, and one that lies
 *   between that part and the whole is taken.
 *
 * What is looked at follows from the file and the cells open alone, never from
 * the machine or the link: the same file opened the same way is answered the
 * same. It is asked once a matrix and a column by every asker together, and
 * kept as long as those cells are open.
 *
 * @module data/anndata/reader/named-totals
 */

import { SharedWorks } from '../../../utils/abort.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { isGroup } from '../../../formats/store.js';
import { elementBytes, encodingType } from '../elements.js';
import { readNullableValues } from '../dataframe.js';
import { readNumbers } from '../values.js';
import { cellMapOf } from '../views/modalities.js';
import { storedModality } from './compute-reads.js';

/**
 * @typedef {import('../reader.js').AnnDataReader} AnnDataReader
 * @typedef {Readonly<{agrees: true}> | Readonly<{agrees: false, why: 'missing'|'short', cells: number, of: number}>} TotalsAgreement
 *   `missing`: `cells` of the file's `of` have no total in it; `short`: of the `of` cells looked at, `cells` have genes that add up to more
 */

/** The runs of neighboring cells looked at of a matrix stored by cells, and the cells of one: neighbors share their stored chunks, and often their sample. */
const RUNS = 16;
const RUN_CELLS = 16;

/** The decoded bytes looked at of a matrix, about: one run of cells, one gene or one strip of them at least. */
const LOOKED_BYTES = 2 ** 25;

/** The genes looked at of a matrix stored by genes, and the bytes one entry of them decodes to (a cell's position and a value). */
const GENES = 32;
const ENTRY_BYTES = 8;

/** How far below the sum of its genes a cell's total may be: a float32's rounding, no count. */
const ROOM = 1e-6;
const isShort = (total, sum) => total < sum * (1 - ROOM) - ROOM;

const AGREES = Object.freeze({ agrees: /** @type {const} */ (true) });

/** @type {WeakMap<Object, SharedWorks>} */
const asked = new WeakMap();

/**
 * Whether the obs column `key` is the total count of the cells of the matrix `element`.
 *
 * @param {AnnDataReader} reader
 * @param {string} element - `X`, `raw/X`, `layers/<name>`, of the root or of a modality (`mod/<m>/…`)
 * @param {string} key - A numeric obs column the file stores, as the dataset presents it
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<TotalsAgreement>}
 */
export function namedTotalsAgree(reader, element, key, { signal = null } = {}) {
  reader._ensureOpen();
  // The rows of the cells open, or the store as the file holds it where all are: a mount makes another root over it.
  const opening = reader._cellSubset?.fileRows ?? reader._baseFullRoot ?? reader._fullRoot ?? reader._root;
  let works = asked.get(opening);
  if (works === undefined) {
    works = new SharedWorks({ keep: true });
    asked.set(opening, works);
  }
  return works.run(JSON.stringify([element, key]), own => agreementOf(reader, element, key, own.signal), { signal });
}

/** `namedTotalsAgree`, the column first: one that lacks a total is refused before the matrix is read. */
async function agreementOf(reader, element, key, signal) {
  const generation = reader._generation;
  const label = `obs['${key}']`;
  const { values, missing, of } = await reader._track('field', `${label}, whether it is each cell's total`, async readOptions => {
    const column = await storedColumn(reader, key, label, readOptions);
    const { modality } = reader._splitMatrix(element);
    const map = modality === null ? null : await cellMapOf(storedModality(reader, modality.modality.name).modality, column.length)(readOptions);
    let missing = 0;
    for (let row = 0; row < column.length; row++) {
      if (map !== null && !map.identity && map.rows[row] < 0) continue;
      if (!(Number.isFinite(column[row]) && column[row] >= 0)) missing++;
    }
    return { values: column, missing, of: map === null ? column.length : map.measured };
  }, signal);
  if (missing > 0) return Object.freeze({ agrees: false, why: 'missing', cells: missing, of });
  const matrix = reader._requireMatrixElement(element);
  const strips = isGroup(matrix.node) ? null : stripsOf(matrix);
  const genes = isGroup(matrix.node) && encodingType(matrix.node) === 'csc_matrix'
    ? fullestGenes(await reader._matrixColumns(matrix, generation, { signal }), matrix)
    : strips?.genes ?? null;
  const { cells, sums } = genes === null
    ? await sumsOfSpreadCells(reader, element, strips?.runBytes ?? 0, signal)
    : { cells: null, sums: await sumsOfGenes(reader, element, genes, signal) };
  reader._assertGeneration(generation, `reading ${label}`);
  // The open cell's row of the store.
  const rows = reader._cellSubset?.fileRows ?? null;
  let short = 0;
  for (let i = 0; i < sums.length; i++) {
    const cell = cells === null ? i : cells[i];
    if (isShort(values[rows === null ? cell : rows[cell]], sums[i])) short++;
  }
  return short === 0 ? AGREES : Object.freeze({ agrees: false, why: 'short', cells: short, of: sums.length });
}

/** The column in every cell of the file, in the store's order; NaN where it holds none. */
async function storedColumn(reader, key, label, readOptions) {
  const obs = await reader._obsFrame(key, readOptions, reader._fullRoot);
  await obs.load([key], readOptions);
  const item = obs.get(key);
  if (!isGroup(item)) return readNumbers(item, 0, item.shape[0], label, readOptions);
  return (await readNullableValues(item, key, encodingType(item), reader._format, null, null, readOptions, null, 'numbers')).values;
}

/**
 * What the chunks of a dense matrix make of the question: the bytes a run of its cells decodes (`runBytes`), and
 * the genes of some of its strips, spread evenly, where the chunks hold a few genes of so many cells that one
 * run is more than is looked at (else `genes` null: its cells are read).
 */
function stripsOf({ node, nRows, start, nVars, sourceVars }) {
  const bytes = elementBytes(node);
  const [chunkRows, chunkGenes] = Array.isArray(node.chunks) ? node.chunks : [1, sourceVars];
  const runBytes = Math.min(nRows, Math.ceil(RUN_CELLS / chunkRows) * chunkRows) * Math.ceil(sourceVars / chunkGenes) * chunkGenes * bytes;
  const stripBytes = nRows * chunkGenes * bytes;
  if (runBytes <= LOOKED_BYTES || stripBytes >= runBytes) return { runBytes, genes: null };
  const count = Math.max(1, Math.floor(LOOKED_BYTES / stripBytes));
  const all = Math.ceil(sourceVars / chunkGenes);
  const genes = Array.from({ length: Math.min(count, all) }, (_, i) => Math.floor((i * all) / Math.min(count, all)) * chunkGenes)
    .flatMap(first => Array.from({ length: chunkGenes }, (_, i) => first + i - start)).filter(gene => gene >= 0 && gene < nVars);
  return { runBytes, genes: genes.length === 0 ? null : genes };
}

/**
 * Every gene summed in some cells spread over the open ones: `cells`, their open positions, and each one's sum.
 * `runBytes`: what a run of them decodes, where the layout prices no rows (`matrixRowsCost`).
 */
async function sumsOfSpreadCells(reader, element, runBytes, signal) {
  const open = reader.nObs;
  const spread = runs => Uint32Array.from({ length: runs * RUN_CELLS }, (_, i) => (
    Math.floor(((runs === 1 ? 0.5 : Math.floor(i / RUN_CELLS) / (runs - 1)) * (open - RUN_CELLS))) + (i % RUN_CELLS)));
  let cells = open <= RUNS * RUN_CELLS ? Uint32Array.from({ length: open }, (_, i) => i) : spread(RUNS);
  const decoded = (await reader.matrixRowsCost(element, cells))?.decodedBytes ?? runBytes * RUNS;
  if (decoded > LOOKED_BYTES && open > RUN_CELLS) cells = spread(Math.max(1, Math.floor((RUNS * LOOKED_BYTES) / decoded)));
  const sums = allocateTypedArray(Float64Array, cells.length, 'The totals of the cells looked at');
  await reader.readMatrixRows(element, cells, { signal, onPart: ({ first, count, pointers, values }) => {
    for (let i = 0; i < count; i++) {
      for (let entry = pointers[i]; entry < pointers[i + 1]; entry++) if (values[entry] > 0) sums[first + i] += values[entry];
    }
  } });
  return { cells, sums };
}

/** The genes most cells hold, of a matrix stored by genes. */
function fullestGenes(columns, { start, nVars }) {
  const entries = Array.from({ length: nVars }, (_, gene) => columns.entryCount(start + gene));
  const fullest = entries.map((_, gene) => gene).sort((a, b) => entries[b] - entries[a] || a - b).slice(0, GENES);
  let held = 0;
  return fullest.filter((gene, rank) => (held += entries[gene] * ENTRY_BYTES) <= LOOKED_BYTES || rank === 0);
}

/** Some genes summed in every open cell: at most each cell's sum. */
async function sumsOfGenes(reader, element, genes, signal) {
  const sums = allocateTypedArray(Float64Array, reader.nObs, 'The part of the cells\' totals looked at');
  for (const { indices, values } of await reader.getMatrixColumnsSparse(element, genes, { signal })) {
    for (let entry = 0; entry < indices.length; entry++) if (values[entry] > 0) sums[indices[entry]] += values[entry];
  }
  return sums;
}
