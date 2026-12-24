/**
 * @fileoverview What is said of a name that is a feature of another modality
 * than the one read (`prot:CD3`, `state/managers/modality-features.js`).
 *
 * Wherever one gene is chosen (Color by, a filter, Detailed, an axis) such a
 * feature is taken by its name, and a dot plot draws it in a block of its own
 * (`analysis/ui/analysis-types/dotplot-blocks.js`). Any other analysis or
 * computation over a list of genes reads one matrix, whose genes it ranks,
 * normalizes or sums in one unit: it leaves the features of another modality out, and every one
 * of them says so by this sentence, with what to do.
 *
 * @module app/utils/other-modality
 */

import { PLACES } from '../../words/place-names.js';
import { listNames, quoteName } from '../actions/targets/names.js';

/**
 * @typedef {Object} OtherFeature A name asked for that is a feature of another modality
 * @property {string} asked - As it was asked for (`prot:CD3`, or `CD3`)
 * @property {string} name - The name it is opened under (`prot:CD3`)
 * @property {string} modality
 */

/**
 * What reads the genes of one modality, as `oneModalityText` names it.
 *
 * @typedef {Object} OneModalityReader
 * @property {string} title - As the page names it (`Dot plot`)
 * @property {string|null} [reads] - The modality it reads: the mapped one unless another is said
 * @property {string|null} [matrixOption] - The option of its form that chooses the matrix it reads, of any modality, where it has
 *   one: that is what is changed then, not the data mapping
 */

/** @param {ReadonlyArray<OtherFeature>} features */
const modalitiesOf = features => [...new Set(features.map(({ modality }) => modality))];

/**
 * Why something that reads the genes of one modality takes none of these,
 * and what to do: `"prot:CD3" is of "prot", and Dot plot reads one modality
 * at a time, "rna" now: map "prot" in Data mapping to use it here.`
 *
 * @param {ReadonlyArray<OtherFeature>} features - One or more
 * @param {OneModalityReader} reader
 * @returns {string} Its names marked (`quoteName`)
 */
export function oneModalityText(features, { title, reads = null, matrixOption = null }) {
  const one = features.length === 1;
  const modalities = modalitiesOf(features);
  const it = one ? 'it' : 'them';
  const named = modalities.length === 1 ? quoteName(modalities[0]) : 'one of these';
  const what = matrixOption === null
    ? `map ${named} in ${PLACES.dataMapping.name} to use ${it} here`
    : `choose a matrix of ${named} (${matrixOption}) to use ${it}`;
  return `${listNames(features.map(({ asked }) => asked))} ${one ? 'is' : 'are'} of ${listNames(modalities)}, and ${title} reads one modality at a time${reads === null ? '' : `, ${quoteName(reads)} now`}: ${what}.`;
}

/** What a line that has room for a few words says of them, the sentence behind its (i). */
export const OTHER_MODALITY_LINE = 'Of another modality.';

/**
 * Those of `names`, which `reads` (the mapped modality) has no gene of, that
 * are features of another modality, and what reads the genes: what
 * `oneModalityText` takes. Of the names already read.
 *
 * @param {{featuresAmong?: (names: ReadonlyArray<string>, reads?: string|null) => OtherFeature[], getDataMapping?: () => any}} state - The `DataState`
 * @param {ReadonlyArray<string>} names
 * @param {OneModalityReader} reader
 * @returns {{features: OtherFeature[], reader: OneModalityReader}}
 */
export function otherModalityOf(state, names, { reads = state.getDataMapping?.()?.modality ?? null, ...reader }) {
  return { features: names.length === 0 ? [] : state.featuresAmong?.(names, reads) ?? [], reader: { ...reader, reads } };
}

/**
 * What is said of the one gene a setting names that is a feature of another
 * modality since the data mapping changed: the name to choose it by.
 *
 * @param {OtherFeature} feature
 * @returns {string} Its names marked (`quoteName`)
 */
export const chooseAsText = ({ asked, name, modality }) =>
  `${quoteName(asked)} is a feature of ${quoteName(modality)}, which is not the modality mapped: choose it as ${quoteName(name)}.`;
