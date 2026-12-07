/**
 * UCell (`numerics/scores/ucell.js`, run by the gene score's program
 * `numerics/programs/gene-score.js`, which Gene signature's UCell is) at its
 * edges, as the UCell package scores (`u_stat`, Bioconductor UCell 2.x): a
 * cell whose set gene has no value has no score; a set of the cell's top
 * genes scores 1 and one with no gene within the max rank 0; a max rank past
 * the genes is the gene count; a NaN among a cell's set values sorts after
 * every value, whichever engine sorts. The reference scores, by cells and by
 * genes, are `numerics-gene-score.test.mjs`'s.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { blocksOf, inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { GENE_SCORE } from '../assets/js/numerics/programs/gene-score.js';
import { ucellSortCell } from '../assets/js/numerics/scores/ucell.js';

/** UCell of `set` (var positions) for every cell of `rows` (dense, cell by cell), read `orientation`. */
function ucell(rows, set, maxRank, orientation) {
  const matrix = inMemoryMatrix({
    format: 'csr',
    shape: [rows.length, rows[0].length],
    indptr: rows.reduce((pointers, row) => [...pointers, pointers.at(-1) + row.filter(value => value !== 0).length], [0]),
    indices: rows.flatMap(row => row.flatMap((value, gene) => (value === 0 ? [] : [gene]))),
    data: rows.flatMap(row => row.filter(value => value !== 0)),
  });
  const every = Int32Array.from({ length: matrix.genes }, (_, gene) => gene);
  return runInline(GENE_SCORE, {
    params: { flavor: 'ucell', values: 'stored', maxRank },
    inputs: { X: blocksOf(matrix, { orientation, genes: every }), scopeRow: new Uint32Array(0), totals: new Float64Array(0), setGenes: Int32Array.from(set) },
  }).outputs.score;
}

for (const [how, orientation] of [['by cells', BY_CELLS], ['by genes', BY_GENES]]) {
  test(`UCell ${how}: no score where a set gene has no value; 1 for the cell's top genes, 0 with none within the max rank`, () => {
    // Cell 0: set gene 1 has no value; cell 1: every value.
    assert.deepEqual(Array.from(ucell([[1, NaN, 2], [3, 2, 1]], [0, 1], 3, orientation), Number.isNaN), [true, false]);
    // One cell of five genes: genes 3 and 4 hold its two lowest values, 0 and 1 its two highest.
    const cell = [[5, 4, 3, 1, 0.5]];
    assert.deepEqual(Array.from(ucell(cell, [3, 4], 3, orientation)), [0], 'no set gene within the max rank: 0, as UCell');
    assert.deepEqual(Array.from(ucell(cell, [0, 1], 3, orientation)), [1]);
    // A max rank past the genes is the gene count: the lowest two of five score as at a max rank of 5.
    assert.deepEqual(Array.from(ucell(cell, [3, 4], 1500, orientation)), Array.from(ucell(cell, [3, 4], 5, orientation)));
  });
}

test('a NaN among a cell\'s set values sorts after every value', () => {
  const values = Float32Array.of(NaN, 2, 1, NaN, 3);
  const sorted = new Float32Array(5);
  ucellSortCell(values, 0, 5, new Int32Array(5), sorted, new Uint16Array(5), 0);
  assert.deepEqual([...sorted].slice(0, 3), [1, 2, 3]);
  assert.ok(Number.isNaN(sorted[3]) && Number.isNaN(sorted[4]));
});
