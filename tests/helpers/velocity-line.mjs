/**
 * What the validation tests of RNA velocity and of its fates share: cells
 * planted along a line whose unspliced counts are what the spliced ones will
 * be, the dataset a page opens of them, and how far two arrays lie apart.
 */
import assert from 'node:assert/strict';

import { inMemoryMatrix } from '../../assets/js/numerics/pass/blocks.js';
import { array, sparse } from './anndata-store.mjs';

/** The largest difference of two arrays, over the entries `keep` holds. */
export function apart(made, expected, { relative = false, keep = () => true } = {}) {
  assert.equal(made.length, expected.length);
  let most = 0;
  for (let at = 0; at < made.length; at++) {
    if (!keep(at)) continue;
    const difference = Math.abs(made[at] - expected[at]) / (relative ? Math.abs(expected[at]) : 1);
    assert.ok(Number.isFinite(difference), `entry ${at}: ${made[at]} against ${expected[at]}`);
    most = Math.max(most, difference);
  }
  return most;
}

/** A matrix of `rows` by `genes` from its values, its zeros not stored. */
function matrixOf(rows, genes, valueAt) {
  const [indptr, indices, data] = [[0], [], []];
  for (let row = 0; row < rows; row++) {
    for (let gene = 0; gene < genes; gene++) {
      const value = Math.fround(valueAt(row, gene));
      if (value === 0) continue;
      indices.push(gene);
      data.push(value);
    }
    indptr.push(indices.length);
  }
  return inMemoryMatrix({ format: 'csr', shape: [rows, genes], indptr, indices, data });
}

/**
 * `cells` along a line on a plane, each gene rising and falling once along
 * it at a place of its own; the unspliced counts are half of what the
 * spliced ones are `ahead` cells on. `cellAt`, `geneAt`: which cell and
 * gene each row and column holds.
 */
export function plantedLine({ cells = 200, genes = 40, ahead = 6, cellAt = row => row, geneAt = column => column } = {}) {
  const spliced = (cell, gene) => 4 + 3 * Math.cos(2 * Math.PI * (cell / cells - gene / genes));
  const rowOf = new Int32Array(cells);
  for (let row = 0; row < cells; row++) rowOf[cellAt(row)] = row;
  const [indptr, indices] = [[0], []];
  for (let row = 0; row < cells; row++) {
    const near = [];
    for (let step = 1; step <= 8; step++) for (const cell of [cellAt(row) - step, cellAt(row) + step]) if (cell >= 0 && cell < cells) near.push(rowOf[cell]);
    indices.push(...near.sort((a, b) => a - b));
    indptr.push(indices.length);
  }
  const umap = new Float32Array(2 * cells);
  for (let row = 0; row < cells; row++) umap.set([cellAt(row) / 10, cellAt(row) / 20], 2 * row);
  return {
    spliced: matrixOf(cells, genes, (row, column) => spliced(cellAt(row), geneAt(column))),
    unspliced: matrixOf(cells, genes, (row, column) => spliced(cellAt(row) + ahead, geneAt(column)) / 2),
    umap, graph: { indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data: new Float32Array(indices.length).fill(1) },
  };
}

/** What a page of the planted line stores: the layers by `names`, the graph, the layout as its embedding, every gene marked. */
export function lineDataset(line, names = ['spliced', 'unspliced'], { obsm = {} } = {}) {
  const { rows: n, genes } = line.spliced;
  const stored = ({ byRows: { indptr, indices, values } }) => sparse({ format: 'csr', indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data: Float32Array.from(values), shape: [n, genes] });
  const [spliced, unspliced] = [line.spliced, line.unspliced].map(stored);
  return {
    n, genes: Array.from({ length: genes }, (_, gene) => `g${gene}`), X: spliced, layers: { [names[0]]: spliced, [names[1]]: unspliced }, graph: true,
    vars: { highly_variable: array(new Array(genes).fill(true), { dtype: '|b1' }) }, obsm,
  };
}
