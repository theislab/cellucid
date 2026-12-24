/**
 * @fileoverview What one pass over the genes finds of each unit of a test
 * across samples: a gene's sum over the unit's cells, how many of them have a
 * value and how many a value above 0, held in as few bytes as they fit in.
 *
 * A run that tests every category of a field holds genes × units of each, so
 * whole sums below 2³² (counts) take four bytes, a count of cells as many as
 * the largest unit needs, and the cells with a value are kept only for a gene
 * that some cell has none of. What is read back is exact.
 *
 * Pure (importable in Node).
 *
 * @module analysis/stats/unit-sums
 */

/** The first whole number four bytes do not hold. */
const PAST_UINT32 = 2 ** 32;

/** The smallest unsigned array for numbers up to `most`. */
const countsUpTo = most => (most < 2 ** 8 ? Uint8Array : most < 2 ** 16 ? Uint16Array : Uint32Array);

/**
 * @param {number} geneCount
 * @param {Uint32Array} unitCells - Each unit's cells
 */
export function createUnitSums(geneCount, unitCells) {
  const unitCount = unitCells.length;
  let sums = /** @type {Uint32Array|Float64Array} */ (new Uint32Array(geneCount * unitCount));
  const expressing = new (countsUpTo(unitCells.reduce((most, cells) => Math.max(most, cells), 0)))(geneCount * unitCount);
  /** The cells with a value, a unit each, of a gene that some unit's cell has none of. @type {Map<number, Uint32Array>} */
  const measured = new Map();

  return {
    /**
     * Keep a gene's numbers of every unit (`group-expression-summary.js`, one group a unit).
     * @param {number} gene
     * @param {{sum: Float64Array, measured: Uint32Array, expressing: Uint32Array}} summary
     * @param {number} from - Where the gene's units begin in the summary
     */
    keep(gene, summary, from) {
      const at = gene * unitCount;
      const sum = summary.sum.subarray(from, from + unitCount);
      if (sums instanceof Uint32Array && sum.some(value => !(value >= 0 && value < PAST_UINT32 && Number.isInteger(value)))) sums = Float64Array.from(sums);
      sums.set(sum, at);
      expressing.set(summary.expressing.subarray(from, from + unitCount), at);
      const cells = summary.measured.subarray(from, from + unitCount);
      if (cells.some((count, unit) => count !== unitCells[unit])) measured.set(gene, cells.slice());
    },
    /**
     * Every gene's numbers of the units from `first` up to `end`, genes × units: a fit's input.
     * @param {number} first
     * @param {number} end
     * @returns {{sums: Float64Array, measured: Float64Array, expressing: Float64Array}}
     */
    ofUnits(first, end) {
      const units = end - first;
      const out = { sums: new Float64Array(geneCount * units), measured: new Float64Array(geneCount * units), expressing: new Float64Array(geneCount * units) };
      const cells = unitCells.subarray(first, end);
      for (let gene = 0; gene < geneCount; gene++) {
        const from = gene * unitCount + first;
        out.sums.set(sums.subarray(from, from + units), gene * units);
        out.expressing.set(expressing.subarray(from, from + units), gene * units);
        out.measured.set(measured.get(gene)?.subarray(first, end) ?? cells, gene * units);
      }
      return out;
    },
  };
}
