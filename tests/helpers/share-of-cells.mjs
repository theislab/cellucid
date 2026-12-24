/**
 * A share of the cells against every cell, of any store the reader opens:
 * each gene of each matrix (the root's and each modality's), each obs column
 * and each embedding of a store opened in part is what the same store,
 * opened whole, gives for those cells. What the whole holds is the caller's
 * to have compared with the format's own library.
 *
 * Used by the corpora of every format (`formats-corpus-conformance`,
 * `scripts/rds-corpus/check.mjs`), so that no format is read in part by a
 * path only another one's test walks.
 */
import assert from 'node:assert/strict';

import { AnnDataReader } from '../../assets/js/data/anndata/reader.js';
import { matrixRows } from './matrix-rows.mjs';

/** Every value of one matrix, cells x genes, read gene by gene. */
export async function readDense(reader, element, nObs, nVars) {
  const columns = await reader.getMatrixColumns(element, Array.from({ length: nVars }, (_, gene) => gene));
  const dense = new Float32Array(nObs * nVars);
  columns.forEach((column, gene) => {
    assert.equal(column.length, nObs, `${element} gene ${gene}: one value per cell`);
    for (let cell = 0; cell < nObs; cell++) dense[cell * nVars + gene] = column[cell];
  });
  return dense;
}

/** Two runs of numbers, one value like the other (NaN like NaN). */
function assertSameNumbers(actual, expected, where) {
  assert.equal(actual.length, expected.length, `${where}: length`);
  for (let i = 0; i < expected.length; i++) {
    if (!(actual[i] === expected[i] || (Number.isNaN(actual[i]) && Number.isNaN(expected[i])))) {
      assert.fail(`${where}[${i}]: ${actual[i]} for ${expected[i]}`);
    }
  }
}

/** Rows and a cell subset agree with the columns (NaN where not measured, absent from rows). */
export async function checkAccessPaths(reader, element, dense, nObs, nVars, where) {
  const cells = Array.from({ length: nObs }, (_, cell) => cell);
  const rows = await matrixRows(reader, element, cells);
  rows.forEach((row, cell) => {
    const expected = Array.from(dense.subarray(cell * nVars, (cell + 1) * nVars));
    if (expected.every(Number.isNaN)) {
      assert.equal(row.genes.length, 0, `${where}: a cell not measured has no genes`);
      return;
    }
    const values = new Float32Array(nVars);
    row.genes.forEach((gene, i) => { values[gene] = row.values[i]; });
    assertSameNumbers(values, expected, `${where}: cell ${cell} by row`);
  });
  const genes = Array.from({ length: Math.min(nVars, 4) }, (_, gene) => gene);
  const picked = cells.filter(cell => cell % 3 === 0);
  const block = await reader.getMatrixCellSubset(element, picked, genes);
  genes.forEach((gene, g) => {
    const values = new Float32Array(picked.length);
    for (let entry = block.pointers[g]; entry < block.pointers[g + 1]; entry++) values[block.cellIndex[entry]] = block.values[entry];
    assertSameNumbers(values, picked.map(cell => dense[cell * nVars + gene]), `${where}: gene ${gene} of a cell subset`);
  });
  const sparse = await reader.getMatrixColumnsSparse(element, genes);
  sparse.forEach((column, g) => {
    const values = new Float32Array(nObs);
    column.indices.forEach((cell, i) => { values[cell] = column.values[i]; });
    assertSameNumbers(values, cells.map(cell => dense[cell * nVars + genes[g]]), `${where}: sparse gene ${genes[g]}`);
  });
}

/** What a reader lists of its store: every matrix with its genes, every obs column, every embedding with its width. */
async function listed(reader) {
  const probe = await reader.probeMapping();
  const matrices = [];
  const add = (prefix, { X, layers, raw, nVars }) => {
    if (X !== null) matrices.push([`${prefix}X`, nVars]);
    for (const layer of layers) if (layer.usable !== false) matrices.push([`${prefix}layers/${layer.key}`, nVars]);
    if (raw !== null) matrices.push([`${prefix}raw/X`, raw.nVars]);
  };
  add('', { ...probe, nVars: reader.nVars });
  for (const modality of probe.modalities ?? []) add(`mod/${modality.name}/`, modality);
  const obsm = probe.obsm.filter(entry => entry.usable !== false && Array.isArray(entry.shape)).map(entry => [entry.key, entry.shape[1] ?? 1]);
  return { matrices, obs: reader.obsKeys, obsm };
}

/** A field's value at each cell, a category by its name. */
async function fieldOf(reader, key) {
  const field = await reader.getObsField(key);
  return field.dtype === 'categorical' ? Array.from(field.codes, code => (code < 0 ? null : field.categories[code])) : Array.from(field.values);
}

/**
 * Hold a store read for a share of its cells to the same store read whole.
 * Each matrix is read twice over: once with the matrices in the order the
 * store lists them and once in the reverse, by a reader of its own, so that
 * nothing one matrix left behind is taken for another's.
 *
 * @param {{root: Object, readerFormat: Object, name: string, link?: Object|null}} opened - What `openDatasetStore` answers; the caller closes it
 * @param {string} where
 */
export async function assertShareReadsAsWhole(opened, where) {
  const open = async cellSubset => {
    const reader = new AnnDataReader();
    await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, link: opened.link, decodedChunkBytes: 64 * 1024 * 1024, ...(cellSubset === null ? {} : { cellSubset }) });
    return reader;
  };
  const whole = await open(null);
  if (whole.nObs < 3) return;
  const { matrices, obs, obsm } = await listed(whole);
  const all = new Map();
  for (const [element, nVars] of matrices) all.set(element, await readDense(whole, element, whole.nObs, nVars));
  const k = Math.ceil((2 * whole.nObs) / 3);
  for (const inReverse of [false, true]) {
    const reader = await open({ mode: 'subsample', method: 'uniform', k });
    // The stored row of each open cell: a file in priority order opens its first ones.
    const { prefix, openOrder, kept } = reader.cellSubset;
    const rows = prefix === null ? Array.from(openOrder ?? kept) : Array.from({ length: k }, (_, row) => row);
    assert.equal(rows.length, k, `${where}: ${k} cells open`);
    for (const [element, nVars] of inReverse ? [...matrices].reverse() : matrices) {
      const said = `${where}: ${element} of ${k} of ${whole.nObs} cells${inReverse ? ', the matrices in reverse' : ''}`;
      const dense = await readDense(reader, element, k, nVars);
      assertSameNumbers(dense, rows.flatMap(row => Array.from(all.get(element).subarray(row * nVars, (row + 1) * nVars))), said);
      await checkAccessPaths(reader, element, dense, k, nVars, said);
    }
    if (inReverse) continue;
    for (const key of obs) {
      const values = await fieldOf(whole, key);
      assert.deepEqual(await fieldOf(reader, key), rows.map(row => values[row]), `${where}: obs['${key}'] of ${k} cells`);
    }
    for (const [key, width] of obsm) {
      const columns = Array.from({ length: width }, (_, column) => column);
      const values = await whole.readObsmColumns(key, columns);
      assertSameNumbers(await reader.readObsmColumns(key, columns), rows.flatMap(row => Array.from(values.subarray(row * width, (row + 1) * width))), `${where}: obsm['${key}'] of ${k} cells`);
    }
  }
}
