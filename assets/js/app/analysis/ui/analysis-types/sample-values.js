/**
 * @fileoverview What the Run row says of the values a run across samples
 * reads: counts summed or values averaged by sample, whatever Expression
 * values shows. Differential expression across samples and Samples say it
 * alike. The line is of words of a known length; the matrix, whose name may
 * be of any, is in its detail.
 *
 * @module analysis-types/sample-values
 */

import { expressionMatrixName } from '../../../../data/data-mapping.js';
import { RAW_VALUES } from '../../../../data/expression-transform.js';
import { PLACES, placePath } from '../../../../words/place-names.js';

/**
 * @param {Pick<import('../../data/data-layer.js').DataLayer, 'matrixHoldsCounts'|'matrixMixes'|'matrixToRead'|'resolveExpressionMatrix'>} dataLayer
 * @param {string} matrix - The matrix read (`DataLayer.matrixToRead`)
 */
export function valuesOfSamples(dataLayer, matrix) {
  const nameOf = read => expressionMatrixName(dataLayer.resolveExpressionMatrix(read).matrix);
  const name = nameOf(matrix);
  if (dataLayer.matrixHoldsCounts(matrix)) {
    return {
      transform: RAW_VALUES,
      note: {
        text: 'Values: counts, summed by sample',
        detail: `The counts of ${name}, summed over each sample's cells: pseudobulk normalizes the samples itself, whatever ${placePath(PLACES.dataMapping, PLACES.expressionValues)} says.`,
      },
    };
  }
  // Values that are not of one kind say so before anything else (`data/expression-words.js` `valuesNote`).
  if (dataLayer.matrixMixes(matrix) !== null) return { transform: RAW_VALUES, note: null };
  const counted = dataLayer.matrixToRead('auto', 'counts');
  return {
    transform: RAW_VALUES,
    note: {
      text: 'Values: averaged by sample',
      detail: `The values of ${name} as stored, averaged over each sample's cells. Only counts can be summed: ${dataLayer.matrixHoldsCounts(counted) ? `${nameOf(counted)} holds them (Expression matrix)` : 'no matrix of the file is known to hold them'}.`,
    },
  };
}
