/**
 * @fileoverview What is said of many comparisons with one reference. The
 * p-values of each are corrected within it, as limma, edgeR and DESeq2
 * correct a contrast's, so what one group shows does not change when another
 * is added; the more comparisons there are, the likelier one of them shows a
 * change that is only chance. The test of any difference among all the
 * groups, beside them in every table, does not grow so.
 *
 * Differential expression and Composition say it from here: on the line
 * above Run, with the result, and to an agent. Developer docs, "Analysis
 * decisions", hold what was measured.
 *
 * Pure (importable in Node).
 *
 * @module analysis/shared/many-comparisons
 */

import { formatCount, formatCountOf } from '../../../utils/format-units.js';

/** From how many comparisons on it is said: at fewer, the reference's (i) says it. */
const MANY = 4;
/** How often one comparison alone shows a change that is only chance: the 5 % its corrected p-values are read at. */
const ALONE = 0.05;

/** How often one of them does, in words: "1 result in 5", "7 results in 10". */
function oftenWords(share) {
  return share <= 0.5 ? `1 result in ${formatCount(Math.round(1 / share))}` : `${formatCountOf(Math.floor(share * 10), 'result')} in 10`;
}

/**
 * @param {number} comparisons - With the one reference
 * @returns {{line: string, sentence: string}|null} The few words a line has room for, and the whole; null of few comparisons
 */
export function chanceOfMany(comparisons) {
  if (comparisons < MANY) return null;
  const often = oftenWords(1 - (1 - ALONE) ** comparisons);
  return {
    line: `${formatCount(comparisons)} comparisons: check p, any`,
    sentence: `With ${formatCount(comparisons)} comparisons, about ${often} ${often.startsWith('1 ') ? 'shows' : 'show'} a change that is only chance. Check p, any.`,
  };
}
