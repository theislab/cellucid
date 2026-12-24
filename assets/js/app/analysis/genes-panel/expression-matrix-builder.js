/**
 * Expression matrices for the marker heatmap, from a marker run's statistics.
 *
 * A marker run computes every tested gene's mean in every group in the same
 * pass that tests it (`MarkerStatistics.meanInGroupByGroup`), so a heatmap of
 * any genes the run tested reads nothing again: it is those means, rows
 * genes and columns groups, with a transform.
 *
 * @module genes-panel/expression-matrix-builder
 */

import { zscoreRows, log1pTransform } from '../shared/matrix-utils.js';
import { ContractError } from '../../../utils/errors.js';
import { categoryDisplayName } from '../../actions/targets/names.js';
import { changeNames } from '../stats/differential-words.js';
import { formatFixed, formatPValue, formatShare } from '../../../utils/format-units.js';

/**
 * What a group of markers is called wherever a person or an agent reads it:
 * its category as the legend shows it (`categoryDisplayName`: `(empty)` for
 * the one with no name). The heatmap's column headers, the group picker and
 * the CSV `group` column agree character for character, so two exports of one
 * run can be joined.
 *
 * @param {{groupName: unknown, groupId?: string}} group
 * @returns {string}
 */
export function markerGroupName({ groupName, groupId }) {
  if (typeof groupName === 'number' && !Number.isFinite(groupName)) {
    throw new ContractError('group-name-not-finite', `Group "${groupId}" numeric name must be finite`);
  }
  if (typeof groupName !== 'string' && typeof groupName !== 'number' && typeof groupName !== 'boolean') {
    throw new ContractError('group-name-type', `Group "${groupId}" name must be a string, finite number, or boolean`);
  }
  return categoryDisplayName(groupName);
}

/** The fewest groups whose z-scores say more than which mean is the larger: of two, they are 1 and -1 whatever the means. */
const LEAST_Z_SCORED_GROUPS = 3;

/**
 * The transform a heatmap of `groups` groups is drawn with: the one chosen,
 * else (`auto`) each gene's z-score over the groups, or its means where the
 * groups are too few for z-scores to say how far apart they are.
 *
 * @param {'auto'|'none'|'zscore'|'log1p'} transform
 * @param {number} groups
 * @returns {'none'|'zscore'|'log1p'}
 */
function heatmapTransformOf(transform, groups) {
  if (transform !== 'auto') return transform;
  return groups < LEAST_Z_SCORED_GROUPS ? 'none' : 'zscore';
}

/** Apply a heatmap transform to row-major means. */
function transformMatrix(rawValues, nRows, nCols, transform) {
  if (transform === 'zscore') return zscoreRows(rawValues, nRows, nCols);
  if (transform === 'log1p') return log1pTransform(rawValues);
  if (transform === 'none') return rawValues;
  throw Object.assign(new RangeError(`Unknown heatmap transform: ${String(transform)}`), { code: 'heatmap-transform' });
}

/**
 * The heatmap matrix of some genes over some groups of a marker run.
 *
 * @param {import('./constants.js').MarkerStatistics} stats
 * @param {{genes: string[], groupIndices: number[], transform: 'auto'|'none'|'zscore'|'log1p'}} options
 * @returns {import('./constants.js').ExpressionMatrix}
 */
export function markerMatrix(stats, { genes, groupIndices, transform: chosen }) {
  const transform = heatmapTransformOf(chosen, groupIndices.length);
  const geneRow = new Map(stats.genes.map((gene, index) => [gene, index]));
  const nRows = genes.length;
  const nCols = groupIndices.length;
  const rawValues = new Float32Array(nRows * nCols);
  for (let r = 0; r < nRows; r++) {
    const known = geneRow.get(genes[r]);
    if (known === undefined) throw Object.assign(new RangeError(`Gene "${genes[r]}" was not tested in this run`), { code: 'gene-not-tested' });
    for (let c = 0; c < nCols; c++) {
      rawValues[r * nCols + c] = stats.meanInGroupByGroup[groupIndices[c]][known];
    }
  }
  const groups = groupIndices.map(index => stats.groups[index]);
  return {
    genes: [...genes],
    groupIds: groups.map(group => group.groupId),
    groupNames: groups.map(markerGroupName),
    groupColors: groups.map(group => group.color),
    values: transformMatrix(rawValues, nRows, nCols, transform),
    rawValues: transform === 'none' ? null : rawValues,
    nRows,
    nCols,
    transform
  };
}

/**
 * What a square of a marker heatmap says of its gene in its group, a line
 * each: the change, the adjusted and the plain p-value, and the share of the
 * group's cells and of the cells compared against that express the gene. A
 * number the run does not have is said in words.
 *
 * @param {import('./constants.js').MarkerStatistics} stats
 * @param {import('./constants.js').ExpressionMatrix} matrix - Of these statistics, in the order drawn
 * @param {{mode: string}} foldChange - The run's (`metadata.foldChange`)
 * @returns {(gene: number, group: number) => string[]} By a gene's and a group's place in the matrix
 */
export function markerFacts(stats, matrix, foldChange) {
  const geneAt = new Map(stats.genes.map((gene, index) => [gene, index]));
  const groupAt = new Map(stats.groups.map((group, index) => [group.groupId, index]));
  const genes = matrix.genes.map(gene => geneAt.get(gene));
  const groups = matrix.groupIds.map(group => groupAt.get(group));
  const change = changeNames(foldChange).short;
  const others = stats.groups.some(group => group.reference) ? 'In the reference' : 'In the rest';
  const said = (value, write, missing) => (Number.isNaN(value) ? missing : write(value));
  const share = value => formatShare(value, 100);
  return (gene, group) => {
    const of = lanes => lanes[groups[group]][genes[gene]];
    return [
      `${change}: ${said(of(stats.log2FoldChangeByGroup), formatFixed, 'none')}`,
      `Adj. p: ${said(of(stats.adjustedPValuesByGroup), formatPValue, 'not tested')}`,
      `p: ${said(of(stats.pValuesByGroup), formatPValue, 'not tested')}`,
      `Expressing: ${said(of(stats.pctInByGroup), share, 'not measured')}`,
      `${others}: ${said(of(stats.pctRefByGroup), share, 'not measured')}`,
    ];
  };
}
