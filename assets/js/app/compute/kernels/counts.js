/**
 * @fileoverview Whether a run read values that are not what it read them
 * as: the rule every method that reads the matrix keeps, said once.
 *
 * A method that reads the values as counts (PCA's log-normalised values and
 * Pearson residuals, gene selection's flavours that model counts or
 * normalise them) holds every entry to a whole number of 0 or more that a
 * float32 holds exactly: its program counts the entries of each kind on its
 * first traversal (`numerics/pass/kinds.js`) and ends there when one is not
 * a count, and the reader counts the whole numbers a float32 rounds
 * (`streamMatrix`'s `rounded`). Such a run is refused with the counts (the
 * words are the methods', `methods/shared.js` `notCountsSentence`), and no
 * result lands. Of a matrix whose values show estimated counts (the reader's
 * `estimated`; a tool that shares a read among genes writes them) a fraction
 * is a count too, taken as it stands: its recipe says so (`estimatedOf`).
 *
 * Read as stored, what a value that is not finite does is the method's, by
 * what it computes: PCA refuses it (a component has no place for a missing
 * value; `notCountsOf` with `asCounts` false), while gene selection and QC
 * metrics leave it out of its gene's or its cell's numbers and count it
 * (`non_finite` in the summary, said by `methods/shared.js`
 * `nonFiniteSentence`), and their result lands.
 *
 * A run that normalizes by totals it sums is refused by the totals
 * themselves (`numerics/programs/matrix-totals.js`, `matrix-not-finite`):
 * they are over every gene, where `ended` sees the genes its method reads.
 *
 * Numbers only: a kernel imports this, so it is part of the kept code of
 * every method that does.
 *
 * @module app/compute/kernels/counts
 */

/**
 * @typedef {Object} NotCounts - What a run read that it cannot compute from
 * @property {boolean} asCounts - The values were read as counts (else as stored)
 * @property {number} nonFinite
 * @property {number} negative - Read as counts only (0 as stored)
 * @property {number} nonInteger - Read as counts only (0 as stored)
 * @property {number} rounded - Whole numbers a float32 rounds, read as counts only (0 as stored)
 */

/**
 * The entries a run cannot compute from, or null when there is none.
 *
 * @param {Record<string, number>|undefined} counted - The entry kinds the program counted on its first traversal (its
 *   summary's `nonFinite`, `negative` and `nonInteger`); undefined where its step has not run yet
 * @param {{rounded?: number}|null|undefined} read - What the reader answered of the stream (`streamMatrix`)
 * @param {boolean} asCounts
 * @param {boolean} [estimated] - The recipe's (`estimatedOf`): a fraction is a count
 * @returns {NotCounts|null}
 */
export function notCountsOf(counted, read, asCounts, estimated = false) {
  if (counted === undefined) return null;
  const said = asCounts
    ? { asCounts, nonFinite: counted.nonFinite, negative: counted.negative, nonInteger: estimated ? 0 : counted.nonInteger, rounded: read?.rounded ?? 0 }
    : { asCounts, nonFinite: counted.nonFinite, negative: 0, nonInteger: 0, rounded: 0 };
  return said.nonFinite + said.negative + said.nonInteger + said.rounded > 0 ? said : null;
}

/**
 * What a recipe that reads a matrix as counts says of it: that they are estimated. Nothing of whole counts.
 *
 * @param {{holdsCounts?: boolean|null, estimated?: boolean}} expression - The reader's facts of the matrix
 * @returns {{estimated?: true}}
 */
export const estimatedOf = expression => (expression.estimated === true ? { estimated: true } : {});
