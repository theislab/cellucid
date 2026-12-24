/**
 * @fileoverview Differential expression between two groups of cells, a gene
 * or a batch of genes at a time: the tests of `gene-statistics.js` on the
 * two groups' values, with the groups of a run held where they compute.
 *
 * Pure (importable in Node and in a worker). The code fingerprint of
 * Differential expression covers this module
 * (`scripts/kept-code-fingerprints.mjs`).
 *
 * @module analysis/operations/two-group-tests
 */

import {
  createTwoGroupContext,
  geneSampleOf,
  splitTwoGroups,
  twoSampleDifferential
} from './gene-statistics.js';
import { ContractError } from '../../../utils/errors.js';

/**
 * Compute differential expression statistics between two groups.
 *
 * Each group is its values (a numeric array) or the sample of its non-zero
 * entries `{length, indices, values}` (see operations/gene-statistics.js); both
 * give the same numbers. Non-finite values are missing and left out.
 *
 * @param {Object} payload
 * @param {ArrayLike<number>|import('./gene-statistics.js').GeneSample} payload.groupAValues
 * @param {ArrayLike<number>|import('./gene-statistics.js').GeneSample} payload.groupBValues
 * @param {string} [payload.method='wilcox'] - 'wilcox' (Mann-Whitney U) or 'ttest' (Welch's t-test)
 * @returns {Object} Differential expression result
 */
export function computeDifferential(payload) {
  const { groupAValues, groupBValues, method = 'wilcox' } = payload;
  return twoSampleDifferential(
    geneSampleOf(groupAValues, 0),
    geneSampleOf(groupBValues, 1),
    method,
    differentialOptions(payload)
  );
}

/** The test conventions a differential payload names (defaults as `twoSampleDifferential`). */
function differentialOptions(payload) {
  const options = {};
  if (payload.pConvention !== undefined) options.pConvention = payload.pConvention;
  if (payload.foldChange !== undefined) options.foldChange = payload.foldChange;
  return options;
}

/**
 * The two groups of differential expression runs read by gene column, held
 * here by run so a gene is sent as its column alone: no thread gathers the
 * groups' values out of it, and the groups cross to this thread once per run.
 *
 * @type {Map<string, ReturnType<typeof createTwoGroupContext>>}
 */
const twoGroupContexts = new Map();

function requireContextId(contextId) {
  if (typeof contextId !== 'string' || contextId.length === 0) {
    throw new ContractError('two-group-context-id', 'Two-group context id must be a non-empty string');
  }
  return contextId;
}

/**
 * Hold the two groups of one run.
 *
 * @param {{contextId: string, groupOfCell: Uint8Array}} payload - 1 for a cell
 *   of group A, 2 for group B, 0 for neither
 * @returns {{sizeA: number, sizeB: number}}
 */
export function setTwoGroupContext(payload) {
  const contextId = requireContextId(payload.contextId);
  if (twoGroupContexts.has(contextId)) {
    throw Object.assign(new Error(`Two-group context "${contextId}" is already held`), { code: 'two-group-context-held' });
  }
  const context = createTwoGroupContext(payload.groupOfCell);
  twoGroupContexts.set(contextId, context);
  return { sizeA: context.sizeA, sizeB: context.sizeB };
}

/** The held two-group context `contextId`. */
function heldTwoGroupContext(contextId) {
  const context = twoGroupContexts.get(requireContextId(contextId));
  if (context === undefined) {
    throw Object.assign(new Error(`Two-group context "${contextId}" is not held`), { code: 'two-group-context-not-held' });
  }
  return context;
}

/** Per-gene differential expression results, one array a number (`twoSampleDifferential`). */
function differentialBatch(genes, method) {
  return {
    meanA: new Float64Array(genes),
    meanB: new Float64Array(genes),
    pctA: new Float64Array(genes),
    pctB: new Float64Array(genes),
    log2FoldChange: new Float64Array(genes),
    pValue: new Float64Array(genes),
    statistic: new Float64Array(genes),
    score: new Float64Array(genes),
    auroc: new Float64Array(genes),
    nA: new Uint32Array(genes),
    nB: new Uint32Array(genes),
    method
  };
}

/** Store gene `gene`'s result in a batch. */
function storeDifferential(out, gene, result) {
  out.meanA[gene] = result.meanA;
  out.meanB[gene] = result.meanB;
  out.pctA[gene] = result.pctA;
  out.pctB[gene] = result.pctB;
  out.log2FoldChange[gene] = result.log2FoldChange;
  out.pValue[gene] = result.pValue;
  out.statistic[gene] = result.statistic;
  out.score[gene] = result.score;
  out.auroc[gene] = result.auroc;
  out.nA[gene] = result.nA;
  out.nB[gene] = result.nB;
}

/**
 * Differential expression of a batch of gene columns between the held
 * groups: for each, the numbers `computeDifferential` gives for the two
 * groups' values in ascending cell order.
 *
 * @param {{contextId: string, columns: Array<Float32Array|import('./gene-statistics.js').GeneSample>, method: string, pConvention?: string, foldChange?: object}} payload
 * @returns {{meanA: Float64Array, meanB: Float64Array, pctA: Float64Array, pctB: Float64Array, log2FoldChange: Float64Array, pValue: Float64Array, statistic: Float64Array, score: Float64Array, auroc: Float64Array, nA: Uint32Array, nB: Uint32Array, method: string}}
 *   One entry a column
 */
export function computeDifferentialOfColumns(payload) {
  const context = heldTwoGroupContext(payload.contextId);
  const { columns, method } = payload;
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new ContractError('de-columns', 'Differential expression columns must be a non-empty array');
  }
  const options = differentialOptions(payload);
  const out = differentialBatch(columns.length, method);
  columns.forEach((values, gene) => {
    const { sampleA, sampleB } = splitTwoGroups(values, context);
    storeDifferential(out, gene, twoSampleDifferential(sampleA, sampleB, method, options));
  });
  return out;
}

/**
 * Differential expression of a run of genes read in the cells of two groups
 * (`DataLayer.deliverGeneCellSubset`): each gene's non-zero entries over the
 * union of the groups' cells, ascending; the held context (`contextId`) is
 * each union position's group. Each gene gives the numbers
 * `computeDifferential` gives for its two groups' values in ascending cell
 * order; a worker takes a whole run of genes in one task.
 *
 * @param {{contextId: string, block: {pointers: Float64Array, positions: Uint32Array, values: Float32Array}, method: string, pConvention?: string, foldChange?: object}} payload
 *   `pointers` (one more than the genes, from 0) delimit each gene's entries
 *   in `positions` (into the union) and `values`
 * @returns {{meanA: Float64Array, meanB: Float64Array, pctA: Float64Array, pctB: Float64Array, log2FoldChange: Float64Array, pValue: Float64Array, statistic: Float64Array, score: Float64Array, auroc: Float64Array, nA: Uint32Array, nB: Uint32Array, method: string}}
 */
export function computeDifferentialOfSubset(payload) {
  const context = heldTwoGroupContext(payload.contextId);
  const { block, method } = payload;
  const { pointers, positions, values } = block ?? {};
  if (!(pointers instanceof Float64Array) || pointers.length < 1 || pointers[0] !== 0) {
    throw new ContractError('subset-pointers', 'Subset pointers must be a Float64Array starting at 0');
  }
  if (!(positions instanceof Uint32Array) || !(values instanceof Float32Array) ||
      positions.length !== values.length || pointers[pointers.length - 1] !== values.length) {
    throw new ContractError('subset-entries', 'Subset entries must be matching Uint32Array positions and Float32Array values');
  }
  const genes = pointers.length - 1;
  const options = differentialOptions(payload);
  const out = differentialBatch(genes, method);
  for (let gene = 0; gene < genes; gene++) {
    const from = pointers[gene];
    const to = pointers[gene + 1];
    const { sampleA, sampleB } = splitTwoGroups({
      length: context.length,
      indices: positions.subarray(from, to),
      values: values.subarray(from, to)
    }, context);
    storeDifferential(out, gene, twoSampleDifferential(sampleA, sampleB, method, options));
  }
  return out;
}

/**
 * Release the groups of a run.
 *
 * @param {{contextId: string}} payload
 * @returns {{released: boolean}}
 */
export function clearTwoGroupContext(payload) {
  return { released: twoGroupContexts.delete(requireContextId(payload.contextId)) };
}
