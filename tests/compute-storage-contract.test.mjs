/**
 * How a dataset is held is no part of what is computed of it: every method
 * of Compute gives the same arrays, summary and plots, to the bit, whether
 * the file's arrays are whole in memory (one compressed chunk each) or read
 * a range at a time (small chunks, a chunk in part), whether its matrix is
 * stored by cells or by genes, and whether a run is asked of every cell or
 * of the cells of categories that hold them all. (A subsample that would
 * keep every cell is refused, `subsample-keeps-every-cell`: the page opens
 * the whole.)
 *
 * The recipe says which cells were asked for, so two of these runs may be
 * two results; what they hold is one.
 */
import test from 'node:test';

import { rechunked } from './helpers/anndata-store.mjs';
import { plantedCounts, plantedLayers } from './helpers/compute-counts.mjs';
import { ALL_RUNS, N, sameToTheBit } from './helpers/method-openings.mjs';

const IN_MEMORY = { said: 'each array one compressed chunk', stored: tree => rechunked(tree, { compressed: true }) };
const IN_RANGES = { said: 'read in ranges of small chunks, asked of the categories every cell is of', stored: tree => rechunked(tree, { length: 37 }), asks: { field: 'part', categories: ['in', 'out'] } };
const BY_GENES = { said: 'its matrices by genes, in small compressed chunks', stored: tree => rechunked(tree, { length: 53, compressed: true }), dataset: { X: plantedCounts(N, 'csc').X, layers: plantedLayers(N, 'csc') } };

test('every method gives the same bytes from a file in memory, read in ranges and stored by genes, and of every cell however they are asked for', async t => {
  await sameToTheBit(t, [IN_MEMORY, IN_RANGES, BY_GENES], ALL_RUNS, { cells: opening => opening.asks });
});
