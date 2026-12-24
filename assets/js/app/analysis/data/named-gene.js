/**
 * @fileoverview One gene named as a variable (Detailed's, an axis of
 * Correlation or of a map of two values), whichever modality it is of: a gene
 * of the mapped matrix, or a feature of another modality by the name every
 * action takes it by (`prot:CD3`, `state/managers/modality-features.js`).
 *
 * A gene of the mapped matrix is in the values its matrix is shown in; a
 * feature is in its own modality's, read for the cells it was read for. What
 * an analysis says of the values it drew is asked here, never of the mapped
 * matrix for both.
 *
 * An analysis over a list of genes reads one matrix and takes the mapped
 * modality's (`DataLayer.getAvailableVariables`); what it says of the names of
 * another is `utils/other-modality.js`. One that draws genes and proteins
 * beside each other (the dot plot) reads each modality's own matrix in turn,
 * which the data layer takes by name as it takes any other
 * (`matrixOfModality`).
 *
 * @module analysis/data/named-gene
 */

import { modalityRole } from '../../../data/modality-roles.js';

const MODALITY_MATRIX = 'modality:';

const NOUNS = Object.freeze({ genes: 'gene', proteins: 'protein', hashtags: 'hashtag' });

/** What one feature of a modality is called: of a dataset of one, a gene; of a modality that measures something else (`atac`), a feature. @param {string|null} modality */
export const nounOf = modality => (modality === null ? 'gene' : NOUNS[/** @type {keyof typeof NOUNS} */ (modalityRole(modality))] ?? 'feature');

/**
 * The matrix of another modality than the mapped one, as the data layer's
 * reads name it where they take an "Expression matrix": its features go by
 * their own names there (`CD3`).
 * @param {string} modality
 */
export const matrixOfModality = modality => `${MODALITY_MATRIX}${modality}`;

/** The modality whose matrix `matrix` names (`matrixOfModality`); null for one of the mapped modality. @param {string|null} matrix */
export const modalityOfMatrix = matrix => (matrix?.startsWith(MODALITY_MATRIX) === true ? matrix.slice(MODALITY_MATRIX.length) : null);

/** The modality of the feature `key` names or `field` shows; null for a gene of the mapped matrix, or a name of none. */
function modalityOf(state, key, field) {
  if (field !== null) return state.featureOf?.(field)?._sourceField.modality ?? null;
  return state.featureNamed?.(key)?.modality ?? null;
}

/**
 * Whether `key` may be a feature no one opened yet, told without a read: one
 * its modality lists, or whose modality's names are still to be read.
 *
 * @param {import('../../state/core/data-state.js').DataState} state
 * @param {string} key
 */
export const mayBeFeature = (state, key) => modalityOf(state, key, null) !== null && state.mayOpenFeature(key);

/**
 * What the values of a gene are shown in, whether as stored they are counts,
 * and what they are where the samples hold several kinds.
 *
 * @param {import('../../state/core/data-state.js').DataState} state
 * @param {string} key
 * @param {Object|null} field - The gene's, null for a feature no one opened yet
 * @returns {{transform: import('../../../data/expression-transform.js').ExpressionTransform, counts: boolean, mixed: import('../../../data/anndata/probe.js').MixedValues|null}|null} Null for a gene of the mapped matrix, which its matrix answers for
 */
export function featureValues(state, key, field) {
  const modality = modalityOf(state, key, field);
  if (modality === null) return null;
  const mapping = state.featureMapping(modality);
  return { transform: state.shownTransformFor(mapping), counts: state.mappingMatrixHoldsCounts(mapping) === true, mixed: state.mappingMatrixMixes(mapping) };
}

/**
 * What a gene is chosen from: the genes of the mapped matrix, then the
 * features of every other modality, each with its modality beside it, as the
 * gene search lists them.
 *
 * @param {import('../../state/core/data-state.js').DataState} state
 * @param {ReadonlyArray<{key: string}>} genes - Of the mapped matrix
 * @returns {{entries: ReadonlyArray<{key: string, label?: string}>, features: ReadonlyArray<import('../../state/managers/modality-features.js').SearchableFeature>, read: boolean}}
 *   `features`: those at the end of `entries`, in its order; `read`: whether the other modalities' names are read
 *   (`DataState.otherFeatures` reads them)
 */
export function geneChoices(state, genes) {
  const others = (state.featureModalities?.() ?? []).length === 0 ? [] : state.otherFeaturesRead();
  if (others === null || others.length === 0) return { entries: genes, features: [], read: others !== null };
  const mapped = state.getDataMapping()?.modality ?? null;
  return {
    entries: [
      ...(mapped === null ? genes : genes.map(({ key }) => ({ key, label: `${key} · ${mapped}` }))),
      ...others.map(({ name, feature, modality }) => ({ key: name, label: `${feature} · ${modality}` })),
    ],
    features: others,
    read: true,
  };
}
