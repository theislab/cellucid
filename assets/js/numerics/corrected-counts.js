/**
 * @fileoverview A count without its ambient RNA: what the layer
 * `decontXcounts` holds of a count, worked out as it is read.
 *
 * The share c of a cell that is ambient, and for the cell's cluster the ratio
 * r of the ambient profile to the cluster's own at a gene, say how much of a
 * count x of that gene is the cell's own: x / (1 + r · o), o = c / (1 − c)
 * the cell's odds (Yang et al. 2020). One spelling, in float64 and rounded to
 * float32 once, so the browser, Python and R write the same bits.
 *
 * A count stays as it is where nothing is known of it: in a cell with no
 * share (no estimate) or no cluster, and of a gene with no ratio in the
 * cell's cluster. No count becomes 0, so a corrected matrix has the entries
 * of the matrix it is made of.
 *
 * Every function writes into arrays its caller owns and allocates nothing.
 *
 * @module numerics/corrected-counts
 */

/** The largest share below 1 a float32 holds: what a share of 1 is read as, so that a cell keeps its entries. */
const LARGEST_SHARE = 1 - 2 ** -24;

/**
 * The odds of a cell of ambient share `share`; 0, which leaves its counts as
 * they are, for a cell with no estimate (NaN).
 *
 * @param {number} share
 * @returns {number}
 */
export function ambientOdds(share) {
  if (!(share > 0)) return 0;
  const below = Math.min(share, LARGEST_SHARE);
  return below / (1 - below);
}

/**
 * `count` of a gene of ratio `ratio` in the cluster of a cell of odds `odds`,
 * without its ambient part, as a float32.
 *
 * @param {number} count
 * @param {number} ratio
 * @param {number} odds - `ambientOdds`
 * @returns {number}
 */
export function correctedCount(count, ratio, odds) {
  return odds === 0 || ratio !== ratio ? count : Math.fround(count / (1 + ratio * odds));
}

/**
 * What the counts of some rows are corrected by: each row's odds, and the
 * column of its cluster among the ratios'. A row of no cluster has the odds 0.
 *
 * @typedef {Readonly<{odds: Float64Array, columns: Int32Array}>} CorrectedRows
 */

/**
 * The odds and the column of each row, written into `rows`.
 *
 * @param {ArrayLike<number>} shares
 * @param {ArrayLike<number>} codes - The cluster of each row, which is its column among the ratios'; -1 for none
 * @param {CorrectedRows} rows
 */
export function correctedRowsInto(shares, codes, { odds, columns }) {
  for (let row = 0; row < odds.length; row++) {
    columns[row] = Math.max(0, codes[row]);
    odds[row] = codes[row] < 0 ? 0 : ambientOdds(shares[row]);
  }
}

/**
 * The values `[from, to)` of one gene, corrected in place. Value `k` is of
 * row `m = minor[k]` (`k - from` without `minor`), which is row `rowOf[m]` of
 * `rows` (`first + m` without `rowOf`). `ratios[at + column]` is the gene's
 * ratio in a cluster. A cell not read (NaN) stays so.
 *
 * @param {Float32Array} values
 * @param {number} from
 * @param {number} to
 * @param {{minor?: ArrayLike<number>|null, rowOf?: ArrayLike<number>|null, first?: number}} where
 * @param {CorrectedRows} rows
 * @param {ArrayLike<number>} ratios
 * @param {number} at
 */
export function correctGene(values, from, to, { minor = null, rowOf = null, first = 0 }, { odds, columns }, ratios, at) {
  for (let k = from; k < to; k++) {
    const m = minor === null ? k - from : minor[k];
    const row = rowOf === null ? first + m : rowOf[m];
    if (values[k] !== 0) values[k] = correctedCount(values[k], ratios[at + columns[row]], odds[row]);
  }
}

/**
 * The values `[from, to)` of one row, corrected in place: value `k` is of the
 * gene whose ratios start at `width · genes[k]`.
 *
 * @param {Float32Array} values
 * @param {number} from
 * @param {number} to
 * @param {ArrayLike<number>} genes
 * @param {number} odds - The row's
 * @param {ArrayLike<number>} ratios
 * @param {number} width - The ratios' columns
 * @param {number} column - The row's among them
 */
export function correctRow(values, from, to, genes, odds, ratios, width, column) {
  if (odds === 0) return;
  for (let k = from; k < to; k++) values[k] = correctedCount(values[k], ratios[width * genes[k] + column], odds);
}
