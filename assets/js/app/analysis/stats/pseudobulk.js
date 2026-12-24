/**
 * @fileoverview Pseudobulk differential expression: replicates, not cells,
 * are the observations.
 *
 * Each sample's cells of a group are one unit (`sample-units.js`). A gene's
 * sum over each unit's cells is read in one O(nnz) pass over its non-zero
 * entries by the analysis workers (`operations/group-expression-summary.js`,
 * one group a unit; held by `unit-sums.js`), for every gene of the matrix;
 * the model is fit once they are all in (`pseudobulkLimma`), since the
 * normalization and the variance moderation take every gene.
 *
 * A matrix of counts (the Data-mapping `counts` flag): each unit's summed
 * counts, normalized as edgeR normalizes samples
 * (`numerics/linear-models/edger.js`): TMM factors over the genes the
 * expression filter keeps (every gene with it off), on each unit's library
 * size — the sum of its cells' stored totals (`total_counts`:
 * `unitLibrarySizes`) when the file stores them, else the unit's summed
 * counts over those genes (edgeR's default `colSums`) — then
 * log-CPM with edgeR's library-scaled prior (`cpm(log = TRUE, prior.count =
 * 2)` on library × factor). The raw stored counts are always summed,
 * whatever the app's expression transform: normalizing cells before summing
 * them would be wrong. Any other matrix: each unit's mean over its cells, as
 * stored.
 *
 * The values are then fit as limma fits them
 * (`numerics/linear-models/limma-trend.js` `limmaTrend`, in the work the
 * normalization took, allocated once for the run): a linear model per gene
 * on the design `sample-design.js` answers, whose last columns are what is
 * compared, then empirical-Bayes moderation of the variances, its prior
 * estimated from every gene fit (limma-trend: `eBayes(trend = TRUE)`). One
 * column (two groups, or a number) is tested by its moderated t on d + d0
 * degrees of freedom, against no change or, with a smallest change given, a
 * larger one (limma's `treat`; McCarthy & Smyth 2009, Bioinformatics
 * 25:765); several (any difference of the groups) by the moderated F. With a
 * reference among them, each other group is compared with it too, by the
 * moderated t of its column in the same model: the samples of every group
 * say how much samples differ (limma's `topTable` of one coefficient). The
 * effect is in the units of the values: of log2-CPM a log2 fold change, for
 * a number the change for one more of it, for any difference the group
 * highest in the fit less the lowest. Of two groups' means as stored it is
 * the fold change of the means the model gives them (`foldChangeOfMeans`).
 * Samples of a donor in several groups beside donors in one share a
 * correlation, estimated first over every gene (`duplicateCorrelation`).
 * This is the limma-trend pipeline of the limma user's guide and of
 * pseudobulk benchmarks (Law et al. 2014, Genome Biol 15:R29; Crowell et
 * al. 2020, Nat Commun 11:6077; Squair et al. 2021, Nat Commun 12:5692).
 * Counts can be fit as counts instead, by edgeR's quasi-likelihood
 * (`quasi-likelihood.js`): what comes before the fit and what is said of
 * each gene after it is here, the same for both (`samplesToFit`,
 * `writeTests`, `modelOfFit`).
 *
 * A matrix of counts is filtered first as the edgeR and limma guides and
 * Best Practices' DE chapter filter it (`filterByExpr`, on unless the
 * person turns it off): a gene is kept with a CPM of at least 10 / the
 * median library size × 10⁶ in at least the smallest group's worth of
 * samples (1 / the design's largest leverage) and 15 counts over them, the
 * rest reported untested. edgeR's `filterByExpr(y, design)` on the units'
 * library sizes, then `y[keep, , keep.lib.sizes = FALSE]` (column sums
 * become those of the genes kept; stored totals, the whole
 * transcriptome's, stay) and TMM over the genes kept.
 *
 * A gene no cell of the compared samples expresses (no value above 0) has
 * nothing to fit: it is left out of the fit and of the moderation's prior,
 * as the minimal expression filter of an edgeR/limma pipeline leaves it
 * out, and reported untested.
 *
 * A cell with no value of a gene (NaN: a modality that did not measure it)
 * is left out of that gene's unit sum, as every analysis leaves it out, and
 * the minimum counts measured cells: a unit with fewer measured cells than
 * the minimum is missing (NA) for that gene only — limma fits each gene on
 * its observed units — and each gene says how many units it was fit on.
 * Counts are read against a library, so a gene that only some of a unit's
 * measured cells hold (cells of two joined datasets, one of which did not
 * measure it) is missing for that unit too, whatever the minimum: its sum
 * is of fewer cells than the library is. Such a unit counts 0 of the gene
 * in the expression filter and TMM, which leaves a gene with a 0 on either
 * side out of a pair's factor. With no stored totals the library itself
 * would be short of those genes, and the fit is refused
 * (`pseudobulk-library-missing-values`).
 *
 * @module analysis/stats/pseudobulk
 */

import { medianInPlace } from '../../../numerics/order-stats.js';
import { LIMMA_REFUSALS, LIMMA_ROW, LIMMA_VALUE, limmaRowAt, limmaValueAt, priorVarianceTrend } from '../../../numerics/linear-models/limma.js';
import { limmaTrend, limmaTrendWorkLength, tmmLogCpm } from '../../../numerics/linear-models/limma-trend.js';
import { columnLast } from '../../../numerics/linear-models/design.js';
import { ascendingOrderScratch } from '../../../numerics/numeric-order.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { foldChangeOfMeans } from '../operations/gene-statistics.js';
import { ContractError } from '../../../utils/errors.js';

/** edgeR's `filterByExpr` defaults (edgeR 4.10, `filterByExpr.default`). */
const FILTER_BY_EXPR = Object.freeze({ minCount: 10, minTotalCount: 15, largeN: 10, minProp: 0.7 });
/** edgeR's tolerance on `filterByExpr`'s two thresholds. */
const FILTER_TOLERANCE = 1e-14;

/**
 * A share of a sum over cells that is rounding: over what adding them up
 * rounds by, and far under a float32's step (2⁻²⁴), the least two stored
 * values differ by.
 */
const SUM_ROUNDING = 2 ** -40;

/** The fewest units a kept gene's CPM must reach the cutoff in: the whole number `minSamples` asks for. */
export const samplesNeeded = minSamples => Math.ceil(minSamples - FILTER_TOLERANCE);

/**
 * Each row's leverage in the column space of `design` (R's `hat(design)`),
 * from the Cholesky factor of X'X: a fit's design has full column rank.
 *
 * @param {Float64Array} design - rows × columns, row-major
 * @param {number} rows
 * @param {number} columns
 * @returns {Float64Array}
 */
function designLeverage(design, rows, columns) {
  const gram = new Float64Array(columns * columns);
  for (let r = 0; r < rows; r++) {
    for (let i = 0; i < columns; i++) {
      const xi = design[r * columns + i];
      if (xi === 0) continue;
      for (let j = 0; j <= i; j++) gram[i * columns + j] += xi * design[r * columns + j];
    }
  }
  // gram = L L' (lower).
  for (let j = 0; j < columns; j++) {
    let diagonal = gram[j * columns + j];
    for (let k = 0; k < j; k++) diagonal -= gram[j * columns + k] * gram[j * columns + k];
    if (!(diagonal > 0)) throw new ContractError('pseudobulk-design-dependent', 'The samples\' design has dependent columns');
    const pivot = Math.sqrt(diagonal);
    gram[j * columns + j] = pivot;
    for (let i = j + 1; i < columns; i++) {
      let value = gram[i * columns + j];
      for (let k = 0; k < j; k++) value -= gram[i * columns + k] * gram[j * columns + k];
      gram[i * columns + j] = value / pivot;
    }
  }
  // h_r = |L⁻¹ x_r|².
  const leverage = new Float64Array(rows);
  const z = new Float64Array(columns);
  for (let r = 0; r < rows; r++) {
    let h = 0;
    for (let i = 0; i < columns; i++) {
      let value = design[r * columns + i];
      for (let k = 0; k < i; k++) value -= gram[i * columns + k] * z[k];
      z[i] = value / gram[i * columns + i];
      h += z[i] * z[i];
    }
    leverage[r] = h;
  }
  return leverage;
}

/** The smallest group's worth of units a design has: 1 / its largest leverage. */
export function smallestGroupOf(design, unitCount, columnCount) {
  const leverage = designLeverage(design, unitCount, columnCount);
  let largest = 0;
  for (let k = 0; k < unitCount; k++) if (leverage[k] > largest) largest = leverage[k];
  return 1 / largest;
}

/**
 * The genes edgeR's `filterByExpr(y, design, lib.size)` keeps of a fit's
 * units: a CPM (`y × 10⁶ / lib.size`, as edgeR's `cpm` computes it) of at
 * least `minCount` / the median library size × 10⁶ in at least the
 * smallest group's worth of units (`smallestGroup`, eased above `largeN` by
 * `minProp`), and at least `minTotalCount` counts over the units, each
 * within edgeR's tolerance of 1e-14.
 *
 * @param {Float64Array} sums - genes × units, gene-major
 * @param {number} geneCount
 * @param {number} unitCount
 * @param {Float64Array} libraries - Each unit's library size
 * @param {number} smallestGroup - The units of the smallest group a gene may be expressed in alone
 * @returns {{keep: Uint8Array, kept: number, cpmCutoff: number, minSamples: number}}
 */
export function filterByExpr(sums, geneCount, unitCount, libraries, smallestGroup) {
  const { minCount, minTotalCount, largeN, minProp } = FILTER_BY_EXPR;
  const minSamples = smallestGroup > largeN ? largeN + (smallestGroup - largeN) * minProp : smallestGroup;
  const cpmCutoff = (minCount / medianInPlace(Float64Array.from(libraries), unitCount)) * 1e6;
  const keep = new Uint8Array(geneCount);
  let kept = 0;
  for (let gene = 0; gene < geneCount; gene++) {
    let above = 0;
    let total = 0;
    for (let k = 0; k < unitCount; k++) {
      const count = sums[gene * unitCount + k];
      total += count;
      if ((count * 1e6) / libraries[k] >= cpmCutoff) above += 1;
    }
    if (above >= minSamples - FILTER_TOLERANCE && total >= minTotalCount - FILTER_TOLERANCE) {
      keep[gene] = 1;
      kept += 1;
    }
  }
  return { keep, kept, cpmCutoff, minSamples };
}

/**
 * Whether a gene was fit, and why not where it was not.
 * @enum {number}
 */
export const GENE_STANDING = Object.freeze({ fit: 0, filteredOut: 1, notExpressed: 2, notInEverySample: 3 });

/**
 * @typedef {Object} PseudobulkInput
 * @property {Float64Array} sums - genes × units, gene-major: each gene's sum over each unit's measured cells
 * @property {ArrayLike<number>} measured - genes × units: the unit's cells with a value of the gene
 * @property {ArrayLike<number>} expressing - genes × units: the unit's cells with a value above 0
 * @property {number} geneCount - Every gene of the matrix
 * @property {ArrayLike<number>} unitGroup - Each unit's group (`sample-units.js`)
 * @property {number} groupCount
 * @property {import('./sample-design.js').Question} question
 * @property {{fitUnits: Int32Array, matrix: Float64Array, columns: number, tested: number, against: number[]|null, blocks: Int32Array|null}} design -
 *   `sample-design.js` `sampleDesign`, its units by their place here
 * @property {boolean} counts - The sums are counts: TMM + log-CPM; else each unit's mean, as stored
 * @property {Float64Array|null} [unitLibraries] - Each unit's library size, its cells' stored totals summed (`unitLibrarySizes`);
 *   null: each unit's summed counts (edgeR's `colSums`) over every gene, or over those the expression filter keeps
 * @property {number} minCellsPerSample - A unit with fewer measured cells of a gene is missing for that gene (counts: also one some of whose
 *   measured cells hold no value of it)
 * @property {boolean} [filterByExpression] - Counts: keep the genes edgeR's `filterByExpr` keeps before TMM and the fit
 *   (the column sums then of the genes kept); the rest untested
 * @property {number|null} [smallestGroup] - The units of the smallest group that filter keeps a gene for; null: the design's
 * @property {{mode: 'stored'|'log1p', base: number|null}} foldChange - The fold change of two groups' means as stored (not counts)
 * @property {number} [change] - The smallest change tested (of one column, so of any difference in the comparisons with the
 *   reference alone): p is of a change beyond it, either way
 */

/**
 * What a fit says of each gene of the matrix (an entry a gene; `…ByGroup`: genes × groups).
 *
 * @typedef {Object} PseudobulkGenes
 * @property {Float64Array} meanByGroup - The mean of the group's observed unit values (log2-CPM for counts)
 * @property {Float64Array} pctByGroup - The share of the group's cells above 0, over the units its mean is of: the fit's that have
 *   the gene (of a gene the filter leaves out, those it would be fit on)
 * @property {Int32Array} unitsByGroup - The units fit
 * @property {Int32Array} expressingByGroup - The cells above 0 of those units
 * @property {Float64Array} mean - Of every observed unit
 * @property {Float64Array|null} changeByCategory - Of two responses, genes × 2: the change in each category (`quasi-likelihood.js`)
 * @property {Float64Array} log2FoldChange - The effect (the module's header)
 * @property {Float64Array} statistic - The moderated t, or F
 * @property {Float64Array} pValue
 * @property {Int32Array} highest - Any difference: the group highest and the one lowest in the fit, −1 where the gene has none
 * @property {Int32Array} lowest
 * @property {Uint8Array} standing - `GENE_STANDING`
 * @property {Int32Array} missingUnits - Fit units missing for the gene
 */

/**
 * What one group's comparison with the reference says of each gene of the
 * matrix, NaN where it has no test: its change over the reference, its
 * moderated t (or a quasi-likelihood F's root with the change's sign) and p.
 *
 * @typedef {Object} ComparisonGenes
 * @property {number} group - The group compared, the reference being the first
 * @property {Float64Array} log2FoldChange
 * @property {Float64Array} statistic
 * @property {Float64Array} pValue
 */

/**
 * The samples a fit takes, normalized, and the genes it is of.
 *
 * @typedef {Object} FitSamples
 * @property {PseudobulkGenes} genes - Every gene's numbers but its test's
 * @property {Int32Array} fitGenes - The genes fit, ascending
 * @property {Int32Array} groupOf - The group of each fit unit
 * @property {Float64Array} values - genes × fit units: the values the means are of (log2-CPM for counts), NaN where missing
 * @property {Float64Array|null} libraries - Counts: each fit unit's library size, its TMM factor, the unit the factors are read
 *   against and the expression filter
 * @property {Float64Array|null} factors
 * @property {number|null} reference
 * @property {ReturnType<typeof filterByExpr>|null} filter
 */

/**
 * What comes before a fit: the samples' values (counts: edgeR's TMM and
 * log-CPM), each group's numbers of every gene, and which genes are fit.
 *
 * @param {PseudobulkInput} input
 * @param {Float64Array} work - `limmaTrendWorkLength(genes, fit units, columns)` values
 * @param {{complete: boolean}} takes - `complete`: only genes with every fit unit are fit
 * @returns {FitSamples}
 */
export function samplesToFit({
  sums, measured, expressing, geneCount, unitGroup, groupCount, question, design, counts, unitLibraries = null, minCellsPerSample, filterByExpression = false, smallestGroup = null
}, work, { complete }) {
  const unitCount = unitGroup.length;
  if (sums.length !== geneCount * unitCount || measured.length !== sums.length || expressing.length !== sums.length) {
    throw new ContractError('pseudobulk-sums-shape', 'Pseudobulk sums, measured and expressing are genes × units');
  }
  if (unitLibraries !== null && unitLibraries.length !== unitCount) {
    throw new ContractError('pseudobulk-library-sizes', 'The units\' library sizes need one a unit');
  }
  const { fitUnits, matrix, columns } = design;
  const fitCount = fitUnits.length;
  const groupOf = Int32Array.from(fitUnits, unit => unitGroup[unit]);
  // Each fit unit's values: log-CPM of its sums (counts), else its means.
  const unitCells = counts ? mostMeasured({ measured, geneCount, unitCount, fitUnits }) : null;
  const { values, libraries, factors, reference, filter } = counts
    ? countValues({ sums, measured, unitCells, geneCount, unitCount, fitUnits, matrix, columns, unitLibraries, filterByExpression, smallestGroup, work })
    : { values: meanValues({ sums, measured, geneCount, unitCount, fitUnits }), libraries: null, factors: null, reference: null, filter: null };

  const genes = {
    meanByGroup: new Float64Array(geneCount * groupCount).fill(NaN),
    pctByGroup: new Float64Array(geneCount * groupCount).fill(NaN),
    unitsByGroup: new Int32Array(geneCount * groupCount),
    expressingByGroup: new Int32Array(geneCount * groupCount),
    mean: new Float64Array(geneCount).fill(NaN),
    changeByCategory: null,
    log2FoldChange: new Float64Array(geneCount).fill(NaN),
    statistic: new Float64Array(geneCount).fill(NaN),
    pValue: new Float64Array(geneCount).fill(NaN),
    highest: new Int32Array(geneCount).fill(-1),
    lowest: new Int32Array(geneCount).fill(-1),
    standing: new Uint8Array(geneCount),
    missingUnits: new Int32Array(geneCount)
  };
  // Missing units, each group's numbers over the units the gene is fit on, so that every one of them is of the same cells
  // (a unit the design left out, or one missing for this gene, is in none), and the genes some cell of the fit expresses.
  const fitGenes = [];
  const cells = new Float64Array(groupCount);
  const above = new Float64Array(groupCount);
  const totals = new Float64Array(groupCount);
  for (let gene = 0; gene < geneCount; gene++) {
    cells.fill(0);
    above.fill(0);
    totals.fill(0);
    const kept = filter === null || filter.keep[gene] !== 0;
    let observed = 0;
    let total = 0;
    for (let k = 0; k < fitCount; k++) {
      const at = gene * unitCount + fitUnits[k];
      if (measured[at] < minCellsPerSample || (unitCells !== null && measured[at] < unitCells[k])) {
        if (!kept) continue;
        values[gene * fitCount + k] = NaN;
        genes.missingUnits[gene] += 1;
        continue;
      }
      cells[groupOf[k]] += measured[at];
      above[groupOf[k]] += expressing[at];
      if (!kept) continue;
      const value = values[gene * fitCount + k];
      genes.unitsByGroup[gene * groupCount + groupOf[k]] += 1;
      totals[groupOf[k]] += value;
      total += value;
      observed += 1;
    }
    for (let group = 0; group < groupCount; group++) {
      const units = genes.unitsByGroup[gene * groupCount + group];
      if (units > 0) genes.meanByGroup[gene * groupCount + group] = totals[group] / units;
      genes.expressingByGroup[gene * groupCount + group] = above[group];
      if (cells[group] > 0) genes.pctByGroup[gene * groupCount + group] = (100 * above[group]) / cells[group];
    }
    if (!kept) {
      genes.standing[gene] = GENE_STANDING.filteredOut;
      continue;
    }
    if (observed > 0) genes.mean[gene] = total / observed;
    if (above.every(count => count === 0)) genes.standing[gene] = GENE_STANDING.notExpressed;
    else if (complete && observed < fitCount) genes.standing[gene] = GENE_STANDING.notInEverySample;
    else fitGenes.push(gene);
  }
  if (fitGenes.length === 0) {
    throw genes.standing.includes(GENE_STANDING.notInEverySample)
      ? new KernelRefusal('pseudobulk-no-gene-in-every-sample', { question })
      : new KernelRefusal('pseudobulk-no-gene-expressed');
  }
  return { genes, fitGenes: Int32Array.from(fitGenes), groupOf, values, libraries, factors, reference, filter };
}

/**
 * The numbers of a comparison with the reference, none written yet.
 *
 * @param {number} group
 * @param {number} geneCount
 * @returns {ComparisonGenes}
 */
export function comparisonGenes(group, geneCount) {
  const none = () => new Float64Array(geneCount).fill(NaN);
  return { group, log2FoldChange: none(), statistic: none(), pValue: none() };
}

/**
 * Each gene's test into its numbers: the statistic, p and the change. Of any
 * difference the change is the group highest in the fit less the lowest,
 * with which they are. A gene with no p has no test.
 *
 * @param {PseudobulkGenes|ComparisonGenes} genes - A comparison's: of one column
 * @param {{fitGenes: Int32Array, groupOf: Int32Array, question: import('./sample-design.js').Question}} fit
 * @param {Object} test - Of a gene fit, by its place among those fit
 * @param {(row: number) => number} test.pValue
 * @param {(row: number) => number} test.statistic - A t, or for any difference an F
 * @param {(row: number, column: number) => number} test.coefficient - Of each tested column
 * @param {(coefficient: number, row: number, gene: number) => number} [test.change] - The change of one column's coefficient, itself unless given
 */
export function writeTests(genes, { fitGenes, groupOf, question }, { pValue, statistic, coefficient, change = value => value }) {
  // The groups an F is of, as the design codes them: ascending, the first the one the others are read against.
  const levels = question === 'any' ? [...new Set(groupOf)].sort((a, b) => a - b) : [];
  const groups = /** @type {PseudobulkGenes} */ (genes);
  const groupCount = question === 'any' ? groups.meanByGroup.length / groups.mean.length : 0;
  fitGenes.forEach((gene, row) => {
    const p = pValue(row);
    if (!Number.isFinite(p)) return;
    genes.statistic[gene] = statistic(row);
    genes.pValue[gene] = p;
    if (question !== 'any') {
      genes.log2FoldChange[gene] = change(coefficient(row, 0), row, gene);
      return;
    }
    // Two groups are one column, whose coefficient is the second less the first.
    const estimates = levels.map((_, level) => (level === 0 ? 0 : coefficient(row, level - 1)));
    const holds = level => groups.unitsByGroup[gene * groupCount + levels[level]] > 0;
    // Without a unit of the first group in this gene, the others are read against the one left without a coefficient.
    if (!holds(0)) estimates[estimates.findIndex((estimate, level) => holds(level) && Number.isNaN(estimate))] = 0;
    const told = levels.map((_, level) => level).filter(level => holds(level) && Number.isFinite(estimates[level]));
    const high = told.reduce((best, level) => (estimates[level] > estimates[best] ? level : best));
    const low = told.reduce((best, level) => (estimates[level] < estimates[best] ? level : best));
    genes.log2FoldChange[gene] = estimates[high] - estimates[low];
    groups.highest[gene] = levels[high];
    groups.lowest[gene] = levels[low];
  });
}

/**
 * What a result says of a fit, whichever test it is of (`pseudobulk-words.js`):
 * its samples and columns, how they were normalized, and the genes fit.
 *
 * @param {PseudobulkInput} input
 * @param {Omit<FitSamples, 'values'>} samples
 * @returns {Object}
 */
export function modelOfFit({ geneCount, groupCount, question, design: { fitUnits, columns, tested }, counts, unitLibraries = null, change = 0 }, { fitGenes, groupOf, libraries, factors, reference, filter, genes }) {
  /** The median library size of each group's units fit: how deep it is; null for one with none. */
  const medianLibraries = () => Array.from({ length: groupCount }, (_, group) => {
    const sizes = libraries.filter((_size, k) => groupOf[k] === group);
    return sizes.length === 0 ? null : medianInPlace(sizes, sizes.length);
  });
  return {
    samples: fitUnits.length,
    columns,
    tested,
    // Any difference is of any change: a smallest one is tested of one column.
    change: question === 'any' ? 0 : change,
    counts,
    libraries: counts ? (unitLibraries === null ? 'column sums' : 'stored totals') : null,
    librarySizes: libraries === null ? null : Array.from(libraries),
    medianLibrarySizes: libraries === null ? null : medianLibraries(),
    // edgeR's filterByExpr (null: not applied): the genes it kept, and its cut.
    filter: filter === null ? null : { kept: filter.kept, of: geneCount, cpmCutoff: filter.cpmCutoff, minSamples: filter.minSamples, ...FILTER_BY_EXPR },
    normFactors: factors === null ? null : Array.from(factors),
    referenceSample: reference,
    genesFit: fitGenes.length,
    genesNotExpressed: genes.standing.reduce((count, standing) => count + Number(standing === GENE_STANDING.notExpressed), 0),
  };
}

/** The least, median and largest of the values, which it sorts. */
export function spreadOf(values) {
  values.sort();
  return { min: values[0], median: medianInPlace(Float64Array.from(values), values.length), max: values[values.length - 1] };
}

/**
 * Whether what a design leaves unexplained is rounding alone, in every gene
 * with samples to tell: the samples it takes for alike are the same, so a t
 * and its p would say nothing.
 *
 * @param {Float64Array} values - genes × units; NaN: no value
 * @param {Float64Array} sigmas - Each gene's residual standard deviation; NaN: no samples to tell
 * @param {boolean} logs - The values are logarithms, which round by a share of 1 where they are near 0
 * @returns {boolean} False where no gene has samples to tell, which the fit itself refuses
 */
function onlyRoundingIsLeft(values, sigmas, logs) {
  const units = values.length / sigmas.length;
  let told = false;
  for (let gene = 0; gene < sigmas.length; gene++) {
    if (Number.isNaN(sigmas[gene])) continue;
    told = true;
    let size = logs ? 1 : 0;
    for (let k = gene * units; k < (gene + 1) * units; k++) if (Math.abs(values[k]) > size) size = Math.abs(values[k]);
    if (sigmas[gene] > SUM_ROUNDING * size) return false;
  }
  return told;
}

/**
 * The fit of every gene of the matrix from its per-unit sums: edgeR's TMM
 * and log-CPM for counts, then limma's `lmFit` and `eBayes(trend = TRUE)`,
 * or `treat`, of what the design tests (the module's header).
 *
 * With a reference, each group's column is fit once more, last in the design
 * and tested alone (`columnLast`): a gene whose samples say nothing of it (none of its group, or of the reference) has no
 * test, where its coefficient among the others would be read against another group.
 *
 * @param {PseudobulkInput} input
 * @returns {{genes: PseudobulkGenes, against: ComparisonGenes[]|null, model: Object}} `against`: each group compared with the
 *   reference; null: there is none. `model`: what the result says of the fit (`pseudobulk-words.js`)
 */
export function pseudobulkLimma(input) {
  const { geneCount, question, counts, foldChange, change = 0, design: { fitUnits, matrix, columns, tested, against, blocks } } = input;
  const fitCount = fitUnits.length;
  // One work for TMM, log-CPM and then limma (limma's for every gene serves the genes fit).
  const work = new Float64Array(limmaTrendWorkLength(geneCount, fitCount, columns));
  const samples = samplesToFit(input, work, { complete: false });
  const { genes, fitGenes, groupOf, values } = samples;
  // limma, on the expressed genes.
  const genesFit = fitGenes.length;
  const fitValues = new Float64Array(genesFit * fitCount);
  fitGenes.forEach((gene, row) => fitValues.set(values.subarray(gene * fitCount, (gene + 1) * fitCount), row * fitCount));
  const coefficients = tested > 1 ? new Float64Array(genesFit * tested) : null;
  const { correlation } = limmaTrend(fitValues, genesFit, fitCount, matrix, columns, tested, work, { change: tested === 1 && question !== 'any' ? change : 0, coefficients, blocks });
  if (onlyRoundingIsLeft(fitValues, work.subarray(limmaRowAt(LIMMA_ROW.sigma, genesFit), limmaRowAt(LIMMA_ROW.sigma, genesFit) + genesFit), counts)) throw new KernelRefusal(LIMMA_REFUSALS.noPriorVariance);
  const statisticAt = limmaRowAt(tested > 1 ? LIMMA_ROW.F : LIMMA_ROW.t, genesFit);
  const pAt = limmaRowAt(LIMMA_ROW.pValue, genesFit);
  const coefficientAt = limmaRowAt(LIMMA_ROW.coefficient, genesFit);
  const priorAt = limmaRowAt(LIMMA_ROW.s2Prior, genesFit);
  writeTests(genes, { fitGenes, groupOf, question }, {
    pValue: row => work[pAt + row],
    // Of one column F is the square of its t, with the same p.
    statistic: row => (tested === 1 && question === 'any' ? work[statisticAt + row] ** 2 : work[statisticAt + row]),
    coefficient: (row, column) => (coefficients === null ? work[coefficientAt + row] : coefficients[row * tested + column]),
    ...(counts || question !== 'groups' ? {} : {
      change: (coefficient, row, gene) => foldChangeOfModel(coefficient, { mean: genes.mean[gene], units: [genes.unitsByGroup[gene * 2], genes.unitsByGroup[gene * 2 + 1]] }, fitValues.subarray(row * fitCount, (row + 1) * fitCount), foldChange)
    })
  });
  const splineDf = work[limmaValueAt(LIMMA_VALUE.splineDf, genesFit)];
  const priorDf = work[limmaValueAt(LIMMA_VALUE.dfPrior, genesFit)];
  const model = {
    ...modelOfFit(input, samples),
    correlation,
    // JSON has no infinity: null is an infinite prior df.
    priorDf: Number.isFinite(priorDf) ? priorDf : null,
    priorVariance: spreadOf(work.slice(priorAt, priorAt + genesFit)),
    trend: splineDf >= 2,
    // What the samples of a gene of any mean would vary by (`donor-forecast.js`).
    priorTrend: priorVarianceTrend(work, genesFit),
    splineDf,
    dfPooled: work[limmaValueAt(LIMMA_VALUE.dfPooled, genesFit)]
  };
  const compared = against === null ? null : against.map((group, at) => {
    limmaTrend(fitValues, genesFit, fitCount, columnLast(matrix, columns, columns - tested + at), columns, 1, work, { change, blocks, correlation });
    const written = comparisonGenes(group, geneCount);
    writeTests(written, { fitGenes, groupOf, question: 'groups' }, {
      pValue: row => work[pAt + row],
      statistic: row => work[limmaRowAt(LIMMA_ROW.t, genesFit) + row],
      coefficient: row => work[coefficientAt + row],
      ...(counts ? {} : {
        change: (coefficient, row, gene) => foldChangeOfModel(coefficient, ofTheTwo(genes, gene, group), fitValues.subarray(row * fitCount, (row + 1) * fitCount).filter((_, k) => groupOf[k] === group || groupOf[k] === 0), foldChange)
      })
    });
    return written;
  });
  return { genes, against: compared, model };
}

/** The mean of a gene over the samples of a group and of the reference, and how many each has. */
function ofTheTwo({ meanByGroup, unitsByGroup, mean }, gene, group) {
  const groupCount = meanByGroup.length / mean.length;
  const [at, first] = [gene * groupCount + group, gene * groupCount];
  const units = [unitsByGroup[at], unitsByGroup[first]];
  return { mean: (meanByGroup[at] * units[0] + meanByGroup[first] * units[1]) / (units[0] + units[1]), units };
}

/** Each fit unit's cells with a value of some gene: the most measured of any. */
function mostMeasured({ measured, geneCount, unitCount, fitUnits }) {
  const cells = new Float64Array(fitUnits.length);
  for (let gene = 0; gene < geneCount; gene++) {
    for (let k = 0; k < fitUnits.length; k++) cells[k] = Math.max(cells[k], measured[gene * unitCount + fitUnits[k]]);
  }
  return cells;
}

/** Each fit unit's mean of a gene over its measured cells, NaN where it has none. */
function meanValues({ sums, measured, geneCount, unitCount, fitUnits }) {
  const fitCount = fitUnits.length;
  const values = new Float64Array(geneCount * fitCount);
  for (let gene = 0; gene < geneCount; gene++) {
    for (let k = 0; k < fitCount; k++) {
      const at = gene * unitCount + fitUnits[k];
      values[gene * fitCount + k] = measured[at] > 0 ? sums[at] / measured[at] : NaN;
    }
  }
  return values;
}

/**
 * Each fit unit's log-CPM of a gene, NaN for a gene the expression filter
 * leaves out, with the library sizes, TMM factors and the filter behind it.
 * A gene fewer of a unit's cells hold than `unitCells` has no sum to set
 * against the unit's library, and counts 0 of it.
 */
function countValues({ sums, measured, unitCells, geneCount, unitCount, fitUnits, matrix, columns, unitLibraries, filterByExpression, smallestGroup, work }) {
  const fitCount = fitUnits.length;
  const fitSums = new Float64Array(geneCount * fitCount);
  for (let gene = 0; gene < geneCount; gene++) {
    for (let k = 0; k < fitCount; k++) {
      const at = gene * unitCount + fitUnits[k];
      if (measured[at] === unitCells[k]) fitSums[gene * fitCount + k] = sums[at];
      else if (unitLibraries === null) throw new KernelRefusal('pseudobulk-library-missing-values');
    }
  }
  /** Each fit unit's column sum over the genes `keep` marks (every gene: null). */
  const columnSums = keep => {
    const out = new Float64Array(fitCount);
    for (let gene = 0; gene < geneCount; gene++) {
      if (keep !== null && keep[gene] === 0) continue;
      for (let k = 0; k < fitCount; k++) out[k] += fitSums[gene * fitCount + k];
    }
    return out;
  };
  const requireLibraries = (libraries, code) => {
    if (libraries.some(library => !(library > 0))) throw new KernelRefusal(code);
    return libraries;
  };
  let libraries = unitLibraries === null
    ? requireLibraries(columnSums(null), 'pseudobulk-sample-no-counts')
    : requireLibraries(Float64Array.from(fitUnits, unit => unitLibraries[unit]), 'pseudobulk-sample-no-totals');
  // edgeR's filterByExpr on these library sizes, then the column sums of the genes it keeps (keep.lib.sizes = FALSE).
  let filter = null;
  let rows = geneCount;
  let tmmSums = fitSums;
  if (filterByExpression) {
    filter = filterByExpr(fitSums, geneCount, fitCount, libraries, smallestGroup ?? smallestGroupOf(matrix, fitCount, columns));
    if (filter.kept === 0) {
      throw new KernelRefusal('pseudobulk-filter-keeps-none', { cpmCutoff: filter.cpmCutoff, samples: samplesNeeded(filter.minSamples) });
    }
    if (unitLibraries === null) libraries = requireLibraries(columnSums(filter.keep), 'pseudobulk-sample-no-counts-kept');
    rows = filter.kept;
    tmmSums = new Float64Array(rows * fitCount);
    for (let gene = 0, row = 0; gene < geneCount; gene++) {
      if (filter.keep[gene] === 1) tmmSums.set(fitSums.subarray(gene * fitCount, (gene + 1) * fitCount), (row++) * fitCount);
    }
  }
  const factors = new Float64Array(fitCount);
  const scratch = ascendingOrderScratch(rows);
  const rowValues = new Float64Array(rows * fitCount);
  const reference = tmmLogCpm(tmmSums, rows, fitCount, libraries, factors, rowValues, work, new Uint32Array(scratch.order), new Uint32Array(scratch.keys));
  if (filter === null) return { values: rowValues, libraries, factors, reference, filter };
  const values = new Float64Array(geneCount * fitCount).fill(NaN);
  for (let gene = 0, row = 0; gene < geneCount; gene++) {
    if (filter.keep[gene] === 1) values.set(rowValues.subarray(row * fitCount, (row++ + 1) * fitCount), gene * fitCount);
  }
  return { values, libraries, factors, reference, filter };
}

/**
 * The fold change of Group A's mean over Group B's as the model gives them:
 * the mean of the gene's units in the two moved by each group's part of the
 * coefficient, which with nothing adjusted for is each group's own mean. A
 * mean below every value compared is none of theirs, so it is no lower.
 *
 * @param {number} coefficient - Group A less Group B
 * @param {{mean: number, units: number[]}} of - The gene's mean over the units of the two, and how many each has
 * @param {Float64Array} values - The gene's values of those units, NaN where missing
 * @param {{mode: 'stored'|'log1p', base: number|null}} foldChange
 */
function foldChangeOfModel(coefficient, { mean, units: [a, b] }, values, foldChange) {
  let minimum = Infinity;
  for (const value of values) if (value < minimum) minimum = value;
  const meanA = Math.max(mean + (coefficient * b) / (a + b), minimum);
  const meanB = Math.max(mean - (coefficient * a) / (a + b), minimum);
  return foldChangeOfMeans(meanA, meanB, minimum, foldChange);
}
