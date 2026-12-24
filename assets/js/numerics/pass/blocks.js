/**
 * @fileoverview A matrix this thread holds, delivered as the blocks of a
 * pass: what the programs' examples, the tests and an in-memory stream fill
 * (`engine/handoff.js` `fillStream`) read, in the one block form a reader
 * delivers from a file.
 *
 * The block form: a block covers majors `[head[0], head[1])` (by cells pass
 * rows, by genes selected genes) with `head[2]` entries; `ptr` holds each
 * major's first entry within the block (and the end), `minor` each entry's
 * selected gene (by cells) or pass row (by genes), ascending within a
 * major, and `val` its canonical value (`entries.js`). Only the scope's
 * cells and the selected genes are in a block.
 *
 * **Pass rows** are the scope's cells ordered by their stored row: the
 * order a file holds them in. Where that is not the scope's own order the
 * pass is `permuted`, and a program is handed where each pass row is in the
 * scope (`passOrderOf`).
 *
 * @module numerics/pass/blocks
 */

import { formatCountOf } from '../../utils/format-units.js';
import { canonicalInto } from './entries.js';
import { BY_CELLS, BY_GENES, passPlan } from './cuts.js';
import { CELL_GRAIN, grainsOf } from './grain.js';
import { ContractError } from '../../utils/errors.js';

/**
 * The first of the entries `[from, to)` whose minor index is at least
 * `value` (`to` when none is): `minor[from … to)` ascends, as a major's
 * do in a block, so the entries of a row unit in a gene, or of a gene unit
 * in a row, are found by a binary search.
 *
 * @param {ArrayLike<number>} minor
 * @param {number} from
 * @param {number} to
 * @param {number} value
 * @returns {number}
 */
export function firstAtOrAfter(minor, from, to, value) {
  let low = from;
  let high = to;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (minor[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * @typedef {Object} CompressedMatrix
 * @property {Float64Array} indptr - `majors + 1` offsets
 * @property {Int32Array} indices - Minor index of each entry, ascending within a major
 * @property {Float32Array} values
 */

/**
 * @typedef {Object} InMemoryMatrix
 * @property {number} rows - Stored rows (cells)
 * @property {number} genes - Columns (genes)
 * @property {CompressedMatrix} byRows - CSR, canonical
 * @property {CompressedMatrix} byGenes - CSC, canonical: the same entries
 */

/**
 * A compressed sparse matrix (scipy's `indptr`/`indices`/`data`, by rows
 * when `format` is `'csr'`, by genes when `'csc'`) as a matrix a pass can
 * read either way. Each major's entries are made canonical in their stored
 * order (`canonicalInto`: duplicates summed, stored zeros dropped, float32
 * values), then the other orientation is made from those entries, so both
 * hold the same values.
 *
 * @param {{format: 'csr'|'csc', shape: [number, number], indptr: ArrayLike<number>, indices: ArrayLike<number>, data: ArrayLike<number>}} matrix -
 *   `shape` is `[cells, genes]` either way
 * @returns {Readonly<InMemoryMatrix>}
 */
export function inMemoryMatrix({ format, shape, indptr, indices, data }) {
  if (format !== 'csr' && format !== 'csc') throw new ContractError('pass-memory-format', `A matrix held in memory is stored by rows ('csr') or by genes ('csc'), not ${String(format)}.`);
  const [rows, genes] = shape;
  const majors = format === 'csr' ? rows : genes;
  const minors = format === 'csr' ? genes : rows;
  if (indptr.length !== majors + 1) throw Object.assign(new RangeError(`A ${format} matrix of ${rows} × ${genes} has ${majors + 1} pointers, not ${indptr.length}.`), { code: 'pass-memory-pointers' });
  const stored = indptr[majors];
  const outPtr = new Float64Array(majors + 1);
  const outIndices = new Int32Array(stored);
  const outValues = new Float32Array(stored);
  let at = 0;
  for (let major = 0; major < majors; major++) {
    for (let e = indptr[major]; e < indptr[major + 1]; e++) {
      if (!(indices[e] >= 0 && indices[e] < minors)) throw Object.assign(new RangeError(`Entry ${e} of a ${format} matrix of ${rows} × ${genes} is at ${indices[e]}, outside its ${formatCountOf(minors, format === 'csr' ? 'gene' : 'row')}.`), { code: 'pass-memory-entry-outside' });
    }
    at = canonicalInto(indices, data, indptr[major], indptr[major + 1], outIndices, outValues, at);
    outPtr[major + 1] = at;
  }
  const own = { indptr: outPtr, indices: outIndices.slice(0, at), values: outValues.slice(0, at) };
  const other = transposed(own, majors, minors);
  return Object.freeze({ rows, genes, byRows: format === 'csr' ? own : other, byGenes: format === 'csr' ? other : own });
}

/** The same entries by the other orientation: each new major's entries in ascending old major. */
function transposed({ indptr, indices, values }, majors, minors) {
  const counts = new Float64Array(minors + 1);
  for (let e = 0; e < indices.length; e++) counts[indices[e] + 1]++;
  for (let m = 0; m < minors; m++) counts[m + 1] += counts[m];
  const next = counts.slice(0, minors);
  const outIndices = new Int32Array(indices.length);
  const outValues = new Float32Array(indices.length);
  for (let major = 0; major < majors; major++) {
    for (let e = indptr[major]; e < indptr[major + 1]; e++) {
      const to = next[indices[e]]++;
      outIndices[to] = major;
      outValues[to] = values[e];
    }
  }
  return { indptr: counts, indices: outIndices, values: outValues };
}

/**
 * The pass rows of a scope: its cells' stored rows ascending, and where
 * each pass row is in the scope.
 *
 * @param {ArrayLike<number>} scope - The scope's cells as stored rows, in the scope's order; distinct
 * @returns {{storedRows: Int32Array, scopeRow: Uint32Array, permuted: boolean}}
 */
export function passOrderOf(scope) {
  const order = Uint32Array.from({ length: scope.length }, (_, s) => s).sort((left, right) => scope[left] - scope[right]);
  const storedRows = Int32Array.from(order, s => scope[s]);
  for (let p = 1; p < storedRows.length; p++) {
    if (storedRows[p] === storedRows[p - 1]) throw Object.assign(new RangeError(`A scope holds each cell once: stored row ${storedRows[p]} is in it twice.`), { code: 'scope-cell-twice' });
  }
  let permuted = false;
  for (let p = 0; p < order.length; p++) {
    if (order[p] !== p) {
      permuted = true;
      break;
    }
  }
  return { storedRows, scopeRow: order, permuted };
}

/**
 * @typedef {Object} PassBlockOptions
 * @property {number} [orientation] - `BY_CELLS` (0, the default) or `BY_GENES` (1)
 * @property {ArrayLike<number>} [scope] - The scope's cells as stored rows, in the scope's order (`passOrderOf`); every row by default
 * @property {ArrayLike<number>} [genes] - The selected genes, ascending var positions; every gene by default
 * @property {number} [slotEntries] - The entries a block is cut to hold (`cuts.js` `SLOT_ENTRIES`)
 * @property {number} [unitEntries] - By genes: the entries a gene unit is cut to hold
 * @property {number} [rowUnit] - By genes: the pass rows a row unit owns
 */

/**
 * The blocks of a pass over `matrix`: a block source (`engine/handoff.js`
 * `BlockSource`) whose `integers` and `plan` are the cut's (`cuts.js`
 * `passPlan`, from the exact entries of each major) and whose
 * `block(j)` is block `j` of one traversal.
 *
 * @param {Readonly<InMemoryMatrix>} matrix
 * @param {PassBlockOptions} [options]
 * @returns {{stream: true, integers: Readonly<Record<string, number>>, plan: Readonly<Record<string, Int32Array>>, block: (j: number) => {head: Int32Array, ptr: Int32Array, minor: Int32Array, val: Float32Array}}}
 */
export function blocksOf(matrix, { orientation = BY_CELLS, scope, genes, slotEntries, unitEntries, rowUnit } = {}) {
  const { storedRows } = passOrderOf(scope ?? Int32Array.from({ length: matrix.rows }, (_, row) => row));
  const selected = genes === undefined ? Int32Array.from({ length: matrix.genes }, (_, gene) => gene) : Int32Array.from(genes);
  for (let k = 0; k < selected.length; k++) {
    if (!(selected[k] >= 0 && selected[k] < matrix.genes) || (k > 0 && selected[k] <= selected[k - 1])) {
      throw Object.assign(new RangeError(`The selected genes are distinct var positions, ascending, of a matrix of ${formatCountOf(matrix.genes, 'gene')}: ${selected[k]} is not.`), { code: 'pass-genes-ascending' });
    }
  }
  const n = storedRows.length;
  const G = selected.length;
  const majors = orientation === BY_CELLS ? n : G;
  // The selected entries of each major: by cells, row p's selected genes; by genes, gene k's scope cells as pass rows.
  const ptr = new Float64Array(majors + 1);
  const minorOf = new Int32Array(orientation === BY_CELLS ? matrix.genes : matrix.rows).fill(-1);
  if (orientation === BY_CELLS) selected.forEach((gene, k) => { minorOf[gene] = k; });
  else storedRows.forEach((row, p) => { minorOf[row] = p; });
  const { indptr, indices, values } = orientation === BY_CELLS ? matrix.byRows : matrix.byGenes;
  const majorOf = orientation === BY_CELLS ? storedRows : selected;
  for (let m = 0; m < majors; m++) {
    let count = 0;
    for (let e = indptr[majorOf[m]]; e < indptr[majorOf[m] + 1]; e++) if (minorOf[indices[e]] >= 0) count++;
    ptr[m + 1] = ptr[m] + count;
  }
  const minor = new Int32Array(ptr[majors]);
  const val = new Float32Array(ptr[majors]);
  for (let m = 0, at = 0; m < majors; m++) {
    for (let e = indptr[majorOf[m]]; e < indptr[majorOf[m] + 1]; e++) {
      const to = minorOf[indices[e]];
      if (to < 0) continue;
      minor[at] = to;
      val[at] = values[e];
      at++;
    }
  }
  const majorEntries = orientation === BY_CELLS
    ? Float64Array.from({ length: grainsOf(n) }, (_, g) => ptr[Math.min(n, (g + 1) * CELL_GRAIN)] - ptr[g * CELL_GRAIN])
    : Float64Array.from({ length: G }, (_, k) => ptr[k + 1] - ptr[k]);
  const { integers, plan } = passPlan({ orientation, rows: n, genes: G, majorEntries, slotEntries, unitEntries, rowUnit });
  const { cuts } = plan;
  return {
    stream: true,
    integers,
    plan,
    block(j) {
      const from = orientation === BY_CELLS ? cuts[j] * CELL_GRAIN : cuts[j];
      const to = orientation === BY_CELLS ? Math.min(n, cuts[j + 1] * CELL_GRAIN) : cuts[j + 1];
      const first = ptr[from];
      return {
        head: Int32Array.of(from, to, ptr[to] - first, 0),
        ptr: Int32Array.from({ length: to - from + 1 }, (_, m) => ptr[from + m] - first),
        minor: minor.subarray(first, ptr[to]),
        val: val.subarray(first, ptr[to]),
      };
    },
  };
}

/**
 * A matrix as a stream a program's example gives: its blocks by cells under
 * `options` (so a run can read it as it is), and `cut`, which the
 * determinism comparison (`tests/helpers/compare-program.mjs`) cuts it
 * under, by cells and by genes.
 *
 * @param {Readonly<InMemoryMatrix>} matrix
 * @param {PassBlockOptions} [options]
 */
export function streamOfMatrix(matrix, options = {}) {
  /** @param {PassBlockOptions} [cut] - What is given overrides `options`; what is undefined is `options`' */
  const cut = (cut = {}) => blocksOf(matrix, { ...options, ...Object.fromEntries(Object.entries(cut).filter(([, value]) => value !== undefined)) });
  return { ...cut(), orientations: [BY_CELLS, BY_GENES], cut };
}

/**
 * A matrix of counts for a program's examples and the tests: `rows` cells ×
 * `genes` genes, about `density` of the entries stored, counts 1 to 9
 * (drawn from `rng`, `numerics/rng.js` `makeStream`), by rows; with `real`,
 * values of (0, 9) that are no counts (a log-normalised matrix, say); with
 * `dropRows` and `dropGenes` holding no entry; with `values` replacing
 * stored values by position (a value that is not a count, say).
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{rows: number, genes: number, density: number, real?: boolean, dropRows?: number[], dropGenes?: number[], values?: Record<number, number>}} shape
 * @returns {Readonly<InMemoryMatrix>}
 */
export function exampleCounts(rng, { rows, genes, density, real = false, dropRows = [], dropGenes = [], values = {} }) {
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let row = 0; row < rows; row++) {
    for (let gene = 0; gene < genes; gene++) {
      if (rng.unit() >= density || dropRows.includes(row) || dropGenes.includes(gene)) continue;
      indices.push(gene);
      data.push(values[data.length] ?? (real ? (1 - rng.unit()) * 9 : 1 + rng.below(9)));
    }
    indptr.push(indices.length);
  }
  return inMemoryMatrix({ format: 'csr', shape: [rows, genes], indptr, indices, data });
}
