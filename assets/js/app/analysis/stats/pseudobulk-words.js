/**
 * @fileoverview What a pseudobulk fit (`pseudobulk.js`,
 * `quasi-likelihood.js`) says to a person: how it normalized its samples,
 * what its expression filter kept and its model (why no fit could be made:
 * `shared/run-refusals.js`). The fit itself answers with numbers and codes:
 * its code is the fingerprint of what it computed, and a sentence there
 * would make every saved result one of another version when it is reworded.
 *
 * @module analysis/stats/pseudobulk-words
 */

import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { samplesNeeded } from './pseudobulk.js';
import { atSeveralValues, designFormula, donorsWords, responsesFormula, takenAlikeWords } from './sample-design-words.js';

/** A number of a fit in words: four significant digits. */
export const fitNumber = value => (value === null ? '∞' : Number(value.toPrecision(4)).toString());

/**
 * How a pseudobulk fit normalized its samples, in words (a result's
 * Statistics and `about`).
 *
 * @param {{model: Object, test: string}} replicates - A result's; the fit's `model` (`priorDf` null: infinite;
 *   `libraryField` the stored totals' field)
 * @returns {string}
 */
export function describePseudobulkNormalisation({ model, test }, { fitted = true } = {}) {
  if (!model.counts) return 'none: each sample\'s mean of the values as stored';
  const factors = model.normFactors;
  const filter = model.filter ?? null;
  const libraries = model.libraries === 'stored totals'
    ? `the samples' summed stored ${model.libraryField}`
    : `the samples' summed counts over ${filter === null ? 'every gene' : 'the genes kept'}`;
  return `raw counts summed per sample (the expression transform does not apply); TMM (edgeR calcNormFactors) on library sizes from ${libraries}` +
    `${fitted ? `, factors ${fitNumber(Math.min(...factors))}–${fitNumber(Math.max(...factors))}` : ''}; ${test === 'quasi-likelihood' ? 'fit as counts, the means shown ' : ''}log-CPM (edgeR cpm, log = TRUE, prior.count = 2)`;
}

/**
 * The expression filter of a pseudobulk fit in words: what edgeR's
 * filterByExpr kept, and its cut; or that every gene with a count was fit.
 *
 * @param {{kept: number, of: number, cpmCutoff: number, minSamples: number, minTotalCount: number}|null} filter - The model's
 * @returns {string}
 */
export function filterWords(filter) {
  if (filter === null) return 'no expression filter: every gene with a count is fit';
  return `edgeR filterByExpr kept ${formatCount(filter.kept)} of ${formatCountOf(filter.of, 'gene')} ` +
    `(a CPM of ${fitNumber(filter.cpmCutoff)} or more in ${formatCountOf(samplesNeeded(filter.minSamples), 'sample')}, ${formatCountOf(filter.minTotalCount, 'count')} in all)`;
}

/** What a design follows, as its formula writes it: the group, or a number. */
const testedTerm = number => number ?? 'group';

/** The statistic of limma-trend, by the question asked. */
const MODERATED = Object.freeze({
  groups: (_model, _number, coefficient) => `moderated t of ${coefficient} on d + d0 df`,
  any: ({ tested }) => `moderated F of the groups' ${formatCountOf(tested, 'coefficient')} on ${tested} and d + d0 df`,
  number: (_model, number) => `moderated t of the change for one more of ${number} on d + d0 df`,
});

/** That of edgeR's quasi-likelihood: an F, of one coefficient its root with the change's sign. */
const QUASI_F = Object.freeze({
  groups: (_model, _number, coefficient) => `F of ${coefficient} on 1 and d + d0 df, shown as its root with the change's sign`,
  any: ({ tested }) => `F of the groups' ${formatCountOf(tested, 'coefficient')} on ${tested} and d + d0 df`,
  number: (_model, number) => `F of the change for one more of ${number} on 1 and d + d0 df, shown as its root with the change's sign`,
  responses: (_model, number) => `F of category:${testedTerm(number)} on 1 and d + d0 df, shown as its root with the difference's sign`,
});

/** The least and most of a spread, and its median; one number where it has one. */
const spreadWords = ({ min, median, max }) => (min === max ? `= ${fitNumber(median)}` : `${fitNumber(min)}–${fitNumber(max)} (median ${fitNumber(median)})`);

/**
 * The pseudobulk fit's model in words: design, moderation and what is tested.
 *
 * @param {{question: string, number: string|null, replicates: Object, groupAName?: string, groupBName?: string}} summary - A comparison's across samples
 * @returns {string}
 */
export function describePseudobulkModel({ question, number, replicates, groupAName, groupBName }) {
  const { model, field, paired, test } = replicates;
  // A comparison with a reference is a coefficient of the model of every group.
  const pairedIn = question === 'number' ? atSeveralValues(number) : question === 'groups' && replicates.beside === undefined ? 'in both groups' : 'in several groups';
  const coefficient = replicates.beside === undefined ? 'the group coefficient' : `the coefficient of ${groupAName} over ${groupBName}`;
  const formula = question === 'responses' ? responsesFormula(replicates, testedTerm(number)) : designFormula(replicates, testedTerm(number));
  const design = question === 'responses' ? `${formula} over ${formatCountOf(model.samples, 'sample')} of ${field} (${donorsWords(replicates)})` : replicates.kept > 0
    ? `${formula} over ${formatCountOf(model.samples, 'sample')} of ${formatCountOf(replicates.pairs + replicates.kept, 'donor')} (${field}; block = donor, duplicateCorrelation ${fitNumber(model.correlation)})`
    : paired
      ? `${formula} over the ${formatCountOf(replicates.pairs, 'sample')} of ${field} ${pairedIn} (each its own level, blocked)`
      : `${formula} over ${formatCountOf(model.samples, 'sample')} of ${field}`;
  const prior = model.priorDf === null
    ? 'prior df infinite (the variances spread no more than chance): each gene\'s variance is the prior\'s'
    : `prior df d0 = ${fitNumber(model.priorDf)}`;
  const variance = `s0² ${spreadWords(model.priorVariance)}`;
  const genes = `from ${formatCountOf(model.genesFit, 'gene')}`;
  const alike = question === 'number' && paired ? `; ${takenAlikeWords(number, field)}` : '';
  if (test === 'quasi-likelihood') {
    return `edgeR estimateDisp, then glmQLFit(robust = TRUE) in its edgeR 3 form and glmQLFTest ${design}: negative-binomial dispersion ${spreadWords(model.dispersion)}, ` +
      `trending with the mean log-CPM; quasi-dispersions moderated, ${prior}, ${variance}, ${genes}; ${QUASI_F[question](model, number, coefficient)}${alike}`;
  }
  const moderation = [...(model.change > 0 ? [`lfc = ${fitNumber(model.change)}`] : []), ...(model.trend ? ['trend = TRUE'] : [])].join(', ');
  return `limma lmFit ${design}, then ${model.change > 0 ? 'treat' : 'eBayes'}${moderation === '' ? '' : `(${moderation})`}: ${prior}, ${variance}` +
    `${model.trend ? ` trending with the mean ${model.counts ? 'log-CPM' : 'value'}` : ''}, ${genes}; ` +
    `${MODERATED[question](model, number, coefficient)}${model.change > 0 ? `, of a log2 fold change beyond ±${fitNumber(model.change)}` : ''}${alike}`;
}
