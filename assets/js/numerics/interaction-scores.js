/**
 * @fileoverview The table of ligand and receptor interactions between types
 * of cells, as LIANA's consensus makes it (`liana.mt.rank_aggregate`,
 * Dimitrov et al. 2022 and 2024; BSD-3-Clause; written here from the
 * published definitions of each score, no code of it is used).
 *
 * It is made of the genes' sums in each type (`programs/type-sums.js`), by
 * programs over these functions: which rows it has
 * (`programs/interaction-rows.js`), their scores
 * (`programs/interaction-scores.js`), how often shuffled labels reach them
 * (`programs/label-shuffles.js`), their combined ranks
 * (`programs/rank-aggregate.js`), and the table in its order
 * (`programs/interaction-table.js`).
 *
 * - **A row** is a source type, a target type and a pair of the list. A
 *   ligand or a receptor may be a complex of several genes: it stands for
 *   its part of the lowest mean in the type, the first listed of equal ones,
 *   the ligand and the receptor each on its own (`standingPart`). The row is
 *   kept where every part of both is in at least a share of the type's
 *   cells.
 * - **Magnitude**, how strongly the two are expressed, from their means `l`
 *   and `r`: `lr_means` (CellPhoneDB) `(l + r) / 2`, 0 where either is 0;
 *   `expr_prod` (Connectome, NATMI) `l · r`; `lrscore` (SingleCellSignalR)
 *   `√(l·r) / (√(l·r) + m)`, `m` the mean of the whole matrix.
 * - **Specificity**, how particular to the two types: `scaled_weight`
 *   (Connectome) the mean of the two z-scores of the means over all cells;
 *   `lr_logfc` (iTALK) the mean of the two log2 fold changes against the
 *   other types' cells, of values before the logarithm; `spec_weight`
 *   (NATMI) the product of each one's share of its means over the types; and
 *   the share of the shuffles that reach `lr_means` (CellPhoneDB).
 *
 * A **pair list** is held by gene slot: the parts of pair `p`'s ligand are
 * `parts[partStart[2p] … partStart[2p + 1])` and of its receptor
 * `parts[partStart[2p + 1] … partStart[2p + 2])`, each a gene's row in the
 * sums, or −1 for a gene the data does not hold.
 *
 * @module numerics/interaction-scores
 */

import { log2 } from './det-math.js';

/**
 * The scores of the real labels a row has, by LIANA's names, in the order
 * `rowScoresInto` writes them: the magnitudes first.
 */
export const ROW_SCORES = Object.freeze(['lr_means', 'expr_prod', 'lrscore', 'scaled_weight', 'lr_logfc', 'spec_weight']);

/** How many of `ROW_SCORES` say the magnitude. */
export const MAGNITUDES = 3;

/**
 * The type the cells of a label count as, or −1 for a label of no type
 * counted and for no label.
 *
 * @param {number} label
 * @param {ArrayLike<number>} typeOfCode - By label: its type, any number but `0 … types − 1` for none
 * @param {number} types
 * @returns {number}
 */
export function typeOfLabel(label, typeOfCode, types) {
  if (label < 0 || label >= typeOfCode.length) return -1;
  const type = typeOfCode[label];
  return type >= 0 && type < types ? type : -1;
}

/**
 * The gene slot a ligand or a receptor stands for in a type, or −1 where a
 * part is in too few of its cells or in no cell given.
 *
 * @param {ArrayLike<number>} parts - Its parts are `parts[from … to)`
 * @param {number} from
 * @param {number} to
 * @param {number} type
 * @param {number} types
 * @param {{sum: ArrayLike<number>, cells: ArrayLike<number>, given: ArrayLike<number>, size: ArrayLike<number>}} sums
 * @param {number} least - The share of the type's cells every part must be in, 0 to 1
 * @returns {number}
 */
export function standingPart(parts, from, to, type, types, { sum, cells, given, size }, least) {
  let best = -1;
  let bestMean = 0;
  for (let at = from; at < to; at++) {
    const slot = parts[at];
    if (slot < 0 || given[slot] === 0 || !(cells[slot * types + type] / size[type] >= least)) return -1;
    const mean = sum[slot * types + type] / size[type];
    if (best < 0 || mean < bestMean) {
      best = slot;
      bestMean = mean;
    }
  }
  return best;
}

/**
 * What a gene is in each type, for the scores: its mean, the mean's z-score
 * over all cells, its log2 fold change against the other types' cells, and
 * the type's share of its means. A share of means that are all 0 is no
 * number.
 *
 * @param {number} slot
 * @param {number} types
 * @param {number} cells - Of every type
 * @param {{sum: ArrayLike<number>, raised: ArrayLike<number>, squares: ArrayLike<number>, size: ArrayLike<number>}} sums
 * @param {{mean: Float64Array, z: Float64Array, change: Float64Array, share: Float64Array}} into - A row of `types` a gene
 */
export function geneInTypesInto(slot, types, cells, { sum, raised, squares, size }, { mean, z, change, share }) {
  const at = slot * types;
  let all = 0;
  let allRaised = 0;
  let means = 0;
  for (let type = 0; type < types; type++) {
    mean[at + type] = sum[at + type] / size[type];
    means += mean[at + type];
    all += sum[at + type];
    allRaised += raised[at + type];
  }
  const over = all / cells;
  const deviation = Math.sqrt(Math.max(0, squares[slot] - all * over) / (cells - 1));
  for (let type = 0; type < types; type++) {
    // A gene of no spread is its mean everywhere: it scores 0.
    z[at + type] = (mean[at + type] - over) / (deviation === 0 ? 1 : deviation);
    change[at + type] = log2(raised[at + type] / size[type] + 1) - log2((allRaised - raised[at + type]) / (cells - size[type]) + 1);
    share[at + type] = means === 0 ? NaN : mean[at + type] / means;
  }
}

/**
 * The scores of a row, each `rows` elements after the one before from
 * `scores[row]`, in the order of `ROW_SCORES`.
 *
 * @param {number} left - The ligand's place in the source: its gene slot times the types, and the type
 * @param {number} right - The receptor's in the target
 * @param {{mean: Float64Array, z: Float64Array, change: Float64Array, share: Float64Array}} genes - `geneInTypesInto`'s
 * @param {number} wholeMean - The mean of the whole matrix
 * @param {Float64Array} scores
 * @param {number} row
 * @param {number} rows
 */
export function rowScoresInto(left, right, { mean, z, change, share }, wholeMean, scores, row, rows) {
  const l = mean[left];
  const r = mean[right];
  const root = Math.sqrt(l * r);
  const shares = share[left] * share[right];
  scores[row] = pairMean(l, r);
  scores[rows + row] = l * r;
  scores[2 * rows + row] = root === 0 && wholeMean === 0 ? NaN : root / (root + wholeMean);
  scores[3 * rows + row] = (z[left] + z[right]) / 2;
  scores[4 * rows + row] = (change[left] + change[right]) / 2;
  scores[5 * rows + row] = shares !== shares ? NaN : shares;
}

/**
 * The mean of a ligand's and a receptor's means, 0 where either is 0: of the
 * real labels and of shuffled ones alike (`programs/label-shuffles.js`).
 *
 * @param {number} l
 * @param {number} r
 * @returns {number}
 */
export function pairMean(l, r) {
  return l === 0 || r === 0 ? 0 : (l + r) / 2;
}
