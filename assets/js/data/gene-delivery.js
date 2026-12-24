/**
 * @fileoverview Gene deliveries: the genes an analysis reads, sent by the
 * AnnData reader worker straight to the analysis worker that computes them,
 * so their values never cross the page's thread.
 *
 * An analysis run opens a gene route (`app/analysis/data/gene-route.js`):
 * one `MessageChannel` per analysis worker, the reader holding one port of
 * each and the worker the other. A delivery request (`deliverColumns`,
 * `deliverCellSubset` in `anndata-reader-worker.js`) reads genes and posts
 * them, transferred, to the workers it names; the page hears only how many
 * bytes went. A worker task then names its delivery instead of carrying the
 * values (`app/analysis/operations/worker-tasks.js` takes it from the worker's inbox).
 *
 * Every port of a route has a generation. A worker the pool replaced (a
 * canceled task outlived its grace, `worker-pool.js`) gets a new port, one
 * generation on; a delivery made for an older generation is dropped, and the
 * task naming it answers `lost`, so the run reads those genes again.
 *
 * What a delivery holds:
 * - `columns`: each gene's non-zero entries (`SparseColumn`,
 *   `{length, indices, values}`), each run of a read's genes (one task's) to
 *   its worker;
 * - `block`: a run of genes of a cell subset, `{pointers, positions,
 *   values}` with positions into the subset, each run to its worker
 *   (differential expression of two groups read by cell).
 *
 * @module data/gene-delivery
 */

import { allocateTypedArray } from '../utils/large-arrays.js';
import { ContractError } from '../utils/errors.js';

/**
 * Bytes one entry of a cell-subset block holds (`subsetRun`): its position
 * in the subset (4) and its value (4). A gene has at most one entry a cell
 * of the subset, so this is also the most a gene of a block holds a cell.
 */
export const CELL_SUBSET_ENTRY_BYTES = 8;

function requireName(value, label) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new ContractError('gene-delivery-text', `${label} must be a non-empty string.`);
  }
  return value;
}

function requireIndex(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ContractError('gene-delivery-count', `${label} must be a non-negative integer.`);
  }
  return value;
}

/**
 * Where the runs of a delivery go, checked: `{route, runs: [{id, worker,
 * generation, first, last}]}`, the runs covering its genes in order (each
 * run one task's genes).
 *
 * @param {Object} delivery
 * @param {number} geneCount
 * @returns {Object}
 */
export function requireRunDelivery(delivery, geneCount) {
  if (delivery === null || typeof delivery !== 'object' || !Array.isArray(delivery.runs) || delivery.runs.length === 0) {
    throw new ContractError('gene-delivery-form', 'A gene delivery names its route and its runs of genes.');
  }
  requireName(delivery.route, 'A gene delivery route');
  let next = 0;
  for (const run of delivery.runs) {
    requireIndex(run.id, 'A gene delivery id');
    requireIndex(run.worker, 'A gene delivery worker');
    requireIndex(run.generation, 'A gene delivery port generation');
    if (run.first !== next || !Number.isSafeInteger(run.last) || run.last <= run.first) {
      throw Object.assign(new RangeError('A gene delivery\'s runs must cover its genes in order.'), { code: 'gene-delivery-runs' });
    }
    next = run.last;
  }
  if (next !== geneCount) throw Object.assign(new RangeError('A gene delivery\'s runs must cover its genes in order.'), { code: 'gene-delivery-runs' });
  return delivery;
}

/**
 * Genes `first` to `last` of a cell-subset block (`pointers`, `cellIndex`,
 * `values`, as `AnnDataReader.getMatrixCellSubset` reads it), as a block of
 * their own whose arrays own their buffers: `pointers` from 0, `positions`
 * into the subset's cells.
 *
 * @param {{pointers: Float64Array, cellIndex: Int32Array, values: Float32Array}} block
 * @param {number} first
 * @param {number} last
 * @returns {{pointers: Float64Array, positions: Uint32Array, values: Float32Array}}
 */
export function subsetRun(block, first, last) {
  const { pointers, cellIndex, values } = block;
  const from = pointers[first];
  const to = pointers[last];
  const runPointers = allocateTypedArray(Float64Array, last - first + 1, 'Cell subset gene pointers');
  for (let gene = 0; gene <= last - first; gene++) runPointers[gene] = pointers[first + gene] - from;
  const positions = allocateTypedArray(Uint32Array, to - from, 'Cell subset positions');
  for (let k = from; k < to; k++) positions[k - from] = cellIndex[k];
  const runValues = allocateTypedArray(Float32Array, to - from, 'Cell subset values');
  runValues.set(values.subarray(from, to));
  return { pointers: runPointers, positions, values: runValues };
}
