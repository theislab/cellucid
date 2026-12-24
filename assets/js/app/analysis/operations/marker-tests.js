/**
 * @fileoverview The statistics of a marker run's genes: each cell's group
 * from the codes a run sends, and a batch of genes tested for every group of
 * them (`gene-statistics.js` `groupMarkers`).
 *
 * Pure (importable in Node and in a worker). The code fingerprint of Marker
 * genes covers this module (`scripts/kept-code-fingerprints.mjs`).
 *
 * @module analysis/operations/marker-tests
 */

import { LOG2_FOLD_CHANGE_PSEUDOCOUNT } from './math-utils.js';
import {
  P_CONVENTIONS,
  TEST_METHODS,
  createGroupingContext,
  geneSampleOf,
  groupMarkers,
  isGeneSample
} from './gene-statistics.js';
import { isCategoricalCodes } from '../../../data/categorical-storage-contract.js';
import { ContractError } from '../../../utils/errors.js';
import { groupOfEachCell } from '../shared/run-cells.js';

/**
 * The groups of a marker run, where its genes are tested: each cell's group,
 * every group's size, which groups are tested, the reference (the rest or
 * one group), and the reusable tables of the marker kernel
 * (`gene-statistics.js` `createGroupingContext`).
 *
 * @param {{codes: Uint8Array|Uint16Array|Uint32Array, codeToGroupIndex: Int32Array, groupCount: number, tested: Uint8Array, reference: number}} payload
 */
export function markerContextOf(payload) {
  if (
    payload === null ||
    typeof payload !== 'object' ||
    Array.isArray(payload)
  ) {
    throw new ContractError('marker-context-payload', 'MARKERS_SET_CONTEXT: payload must be an object');
  }
  const { codes, codeToGroupIndex, groupCount, tested, reference } = payload;
  if (!(tested instanceof Uint8Array) || tested.length !== groupCount) {
    throw new ContractError('marker-tested-groups', 'MARKERS_SET_CONTEXT: tested must be a Uint8Array of one flag per group');
  }
  if (!Number.isSafeInteger(reference) || reference < -1 || reference >= groupCount) {
    throw Object.assign(new RangeError('MARKERS_SET_CONTEXT: reference must be -1 or a group index'), { code: 'marker-reference' });
  }

  if (!isCategoricalCodes(codes) || codes.length === 0) {
    throw new ContractError('marker-codes',
      'MARKERS_SET_CONTEXT: codes must be non-empty categorical codes'
    );
  }
  if (
    !(codeToGroupIndex instanceof Int32Array) ||
    codeToGroupIndex.length === 0
  ) {
    throw new ContractError('marker-group-index',
      'MARKERS_SET_CONTEXT: codeToGroupIndex must be a non-empty Int32Array'
    );
  }
  if (!Number.isSafeInteger(groupCount) || groupCount <= 0) {
    throw Object.assign(new RangeError(
      'MARKERS_SET_CONTEXT: groupCount must be a positive integer'
    ), { code: 'marker-group-count' });
  }
  for (let i = 0; i < codeToGroupIndex.length; i++) {
    const groupIndex = codeToGroupIndex[i];
    if (groupIndex < -1 || groupIndex >= groupCount) {
      throw Object.assign(new RangeError(
        `MARKERS_SET_CONTEXT: code ${i} maps outside groupCount`
      ), { code: 'marker-code-outside' });
    }
  }

  return createGroupingContext(groupOfEachCell(codes, codeToGroupIndex, groupCount), groupCount, { tested, reference });
}

/**
 * Statistics of a batch of genes for every tested group of the marker
 * context against its reference (`groupMarkers`), packed gene-major: gene
 * `k`'s value for group `g` is at `k * groupCount + g`, and `nAll` holds
 * each gene's measured grouped cells.
 *
 * `columns` are the genes in every cell: dense Float32Arrays, or samples of
 * their non-zero entries `{length, indices, values}`. Either way the kernel
 * walks the non-zero entries only.
 *
 * Results carry the score (rank-sum z or Welch t, scanpy's `scores`) and
 * AUROC rather than U itself: Mann-Whitney U reaches n1*n2 (20,250,000 for
 * two sides of 4,500 cells), past what Float32 holds exactly, and no reader
 * needs it.
 *
 * @param {ReturnType<typeof markerContextOf>|null} markerContext
 * @param {{columns: Array<Float32Array|import('./gene-statistics.js').GeneSample>, method: string, minCells: number, pConvention: string, foldChange: Object}} payload
 */
export function markerStatistics(markerContext, payload) {
  if (!markerContext?.cellGroupIndex) {
    throw Object.assign(new Error('MARKERS_COMPUTE_GENES: marker context not set'), { code: 'marker-context-not-set' });
  }

  if (
    payload === null ||
    typeof payload !== 'object' ||
    Array.isArray(payload)
  ) {
    throw new ContractError('marker-genes-payload', 'MARKERS_COMPUTE_GENES: payload must be an object');
  }
  const {
    columns,
    method,
    minCells,
    pConvention,
    foldChange
  } = payload;

  if (!Array.isArray(columns) || columns.length === 0) {
    throw new ContractError('marker-gene-columns', 'MARKERS_COMPUTE_GENES: columns must be a non-empty array');
  }
  for (const values of columns) {
    if (!(values instanceof Float32Array) && !isGeneSample(values)) {
      throw new ContractError('gene-sample',
        'MARKERS_COMPUTE_GENES: each column must be a Float32Array or a sample {length, indices, values}'
      );
    }
    if (values.length !== markerContext.cellGroupIndex.length) {
      throw Object.assign(new RangeError(
        'MARKERS_COMPUTE_GENES: column length must exactly match marker context'
      ), { code: 'marker-column-length' });
    }
  }
  if (!TEST_METHODS.includes(method)) {
    throw Object.assign(new RangeError(
      `MARKERS_COMPUTE_GENES: method must be one of ${TEST_METHODS.join(', ')}`
    ), { code: 'de-method' });
  }
  if (!P_CONVENTIONS.includes(pConvention)) {
    throw Object.assign(new RangeError(
      `MARKERS_COMPUTE_GENES: pConvention must be one of ${P_CONVENTIONS.join(', ')}`
    ), { code: 'de-p-convention' });
  }
  if (
    foldChange === null ||
    typeof foldChange !== 'object' ||
    (foldChange.mode !== 'stored' && foldChange.mode !== 'log1p')
  ) {
    throw new ContractError('marker-fold-change', 'MARKERS_COMPUTE_GENES: foldChange must name a mode, stored or log1p');
  }
  if (!Number.isSafeInteger(minCells) || minCells <= 0) {
    throw Object.assign(new RangeError(
      'MARKERS_COMPUTE_GENES: minCells must be a positive integer'
    ), { code: 'de-min-cells' });
  }

  const genes = columns.length;
  const { groupCount } = markerContext;
  const packed = {
    genes,
    groupCount,
    pValues: new Float64Array(genes * groupCount),
    scores: new Float32Array(genes * groupCount),
    auroc: new Float32Array(genes * groupCount),
    log2FoldChange: new Float32Array(genes * groupCount),
    meanInGroup: new Float32Array(genes * groupCount),
    meanOutGroup: new Float32Array(genes * groupCount),
    percentInGroup: new Float32Array(genes * groupCount),
    percentOutGroup: new Float32Array(genes * groupCount),
    nIn: new Uint32Array(genes * groupCount),
    nOut: new Uint32Array(genes * groupCount),
    nAll: new Uint32Array(genes),
  };
  const options = {
    method,
    minCells,
    pConvention,
    foldChange: { pseudocount: LOG2_FOLD_CHANGE_PSEUDOCOUNT, ...foldChange }
  };
  for (let gene = 0; gene < genes; gene++) {
    const result = groupMarkers(geneSampleOf(columns[gene], 0), markerContext, options);
    const at = gene * groupCount;
    packed.pValues.set(result.pValues, at);
    packed.scores.set(result.scores, at);
    packed.auroc.set(result.auroc, at);
    packed.log2FoldChange.set(result.log2FoldChange, at);
    packed.meanInGroup.set(result.meanInGroup, at);
    packed.meanOutGroup.set(result.meanOutGroup, at);
    packed.percentInGroup.set(result.percentInGroup, at);
    packed.percentOutGroup.set(result.percentOutGroup, at);
    packed.nIn.set(result.nIn, at);
    packed.nOut.set(result.nOut, at);
    packed.nAll[gene] = result.nAll;
  }
  return packed;
}
