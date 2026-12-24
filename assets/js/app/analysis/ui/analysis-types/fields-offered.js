/**
 * @fileoverview The fields of the samples an analysis offers to adjust for,
 * or to hold against them (Differential expression, Composition, Samples),
 * and the way to one that is not there yet: what is known of the samples,
 * put on them from a table or read from a field's labels.
 *
 * @module analysis-types/fields-offered
 */

import { knownToDiffer, whyNotOfSamples } from '../../stats/sample-fields.js';
import { mayMeasure } from '../../../utils/field-roles.js';
import { TABLE_COLUMN_OPERATION } from '../../../utils/field-constants.js';
import { findField } from '../../../state/domains/fields.js';
import { NUMBER_PLACE, numberWordings } from '../../../../utils/label-numbers.js';
import { openFactsDialog } from '../../../ui/modules/from-table-dialog.js';

/** Whether a field is a column of the cells: an axis of a layout says nothing of the samples. */
export const isColumn = ({ obsm }) => (obsm ?? null) === null;

/**
 * Whether a field is known to be of each cell and not of the samples, with
 * nothing read for it: an axis of a layout, what Compute wrote for each cell,
 * or a field the page holds that differs within a sample.
 *
 * @param {{isComputedArray?: (slot: 'obs', key: string) => boolean}} state
 * @param {ReadonlyArray<Object|null>|null} parted - The page's fields that part the cells into the test's samples; null where other than fields do
 * @param {Object|null} field - The page's field
 */
const isOfEachCell = (state, parted, field) => field !== null && (!isColumn(field) ||
  (field._isUserDefined !== true && state.isComputedArray?.('obs', field._originalKey ?? field.key) === true) || (parted !== null && knownToDiffer(field, parted)));

/**
 * Categories that could be the samples' by how many of them there are, then
 * numbers. Whether each sample holds one value is known only once a field is
 * read, which the run does: what is known to be of each cell before it
 * ({@link isOfEachCell}) is left out. A field named now is always among them,
 * so that its control shows it and Run says what is wrong with it. One of too
 * many categories to say anything (two fields combined, "f · lung"), and
 * still fewer than the samples, is among them with that reason: left out
 * without a word, it would look lost.
 *
 * @param {Object} input
 * @param {ReadonlyArray<string>} input.asked - The fields named now
 * @param {string} input.samples - The field of the samples
 * @param {ReadonlyArray<{key: string, shown?: string, categoryCount: number|null}>} input.categoricalFields - (a count null until its
 *   field is read); `shown`: what the page calls it, where that is not its key (Compute's)
 * @param {ReadonlyArray<{key: string, shown?: string}>} input.numbers
 * @param {(key: string) => string|null} input.refusal - Why a field cannot be taken, whatever the samples hold
 * @param {{state: any, fieldOf: (key: string) => Object|null}} input.page - The page's state, and its field of a key above
 * @param {ReadonlyArray<string>|null} [input.apart] - The fields whose categories part a sample into several of the
 *   test's, as the conditions compared do; null where highlight pages or a number do
 * @param {number} [input.least] - The fewest categories that say something
 * @param {number} [input.perSample] - The most categories for each sample
 * @returns {Array<{value: string, label: string, group: string, unusable?: string}>}
 */
export function fieldsOffered({ asked, samples, categoricalFields, numbers, refusal, page: { state, fieldOf }, apart = [], least = 0, perSample = 1 }) {
  const held = categoricalFields.find(({ key }) => key === samples)?.categoryCount ?? Infinity;
  const parted = apart === null ? null : [samples, ...apart].map(fieldOf);
  const offered = (field, fits) => asked.includes(field.key) || (refusal(field.key) === null && fits && !isOfEachCell(state, parted, fieldOf(field.key)));
  const tooMany = count => count !== null && count > perSample * held && count < held;
  const fits = count => count === null || (count >= least && (count <= perSample * held || tooMany(count)));
  return [
    ...categoricalFields.filter(field => offered(field, fits(field.categoryCount))).map(({ key, shown = key, categoryCount }) => ({
      value: key, label: shown, group: 'Categories',
      ...(tooMany(categoryCount) && !asked.includes(key) ? { unusable: whyNotOfSamples({ why: 'many', categories: categoryCount }, held) } : {}),
    })),
    ...numbers.filter(field => offered(field, true)).map(({ key, shown = key }) => ({ value: key, label: shown, group: 'Numbers' })),
  ];
}

/**
 * What a form offers under an option (`render-options-form.js`).
 *
 * @typedef {{label: string, title: string, onPress: (opener: HTMLElement, choose: (value: unknown) => void) => void}} OptionBeside
 *   `choose`: takes a value for the option it stands under
 */

/**
 * Facts about the samples from a table, where their fields are chosen.
 *
 * @param {string} samples - The field of the samples, '' for none chosen
 * @returns {OptionBeside}
 */
export function factsOffer(samples) {
  return {
    label: 'Add facts from a table…',
    title: samples === '' ? 'Add what you know of each sample (age, sex, outcome) from a table' : `Add what you know of each ${samples} (age, sex, outcome) from a table`,
    onPress: opener => openFactsDialog({ field: samples === '' ? null : samples, opener }),
  };
}

/** The fields a number was made of already (`field.from-table`), by the names they are shown under. */
export function numbersMadeOf(state) {
  const fields = {};
  return new Set((state?.getFields?.() ?? []).filter(field => field?._isDeleted !== true && field?.kind === 'continuous' && field._operation?.type === TABLE_COLUMN_OPERATION)
    .map(field => findField(state, field._operation.sources[0], fields)?.field.key));
}

/**
 * A number to compare by where the data writes one in the labels of a field
 * ("82-year-old stage") and no number was made of it yet, else from a table.
 * The first number made is chosen.
 *
 * @param {ReadonlyArray<{key: string, categories: ReadonlyArray<unknown>|null}>} fields - (categories null until read)
 * @param {string} samples
 * @param {ReadonlySet<string>} made - The fields a number was made of
 * @returns {OptionBeside}
 */
export function numberOffer(fields, samples, made) {
  const written = fields.find(({ key, categories }) => {
    if (categories === null || made.has(key) || !mayMeasure(key)) return false;
    const [most] = numberWordings(categories.map(String));
    // Labels that are numbers and nothing else are compared as they are.
    return most !== undefined && most.wording !== NUMBER_PLACE && 2 * most.labels > categories.length;
  });
  const chosen = choose => columns => {
    const number = columns.find(({ kind }) => kind === 'continuous');
    if (number !== undefined) choose(number.name);
  };
  if (written === undefined) return { ...factsOffer(samples), onPress: (opener, choose) => openFactsDialog({ field: samples === '' ? null : samples, opener, added: chosen(choose) }) };
  return {
    label: `Take it from ${written.key}…`,
    title: `Read the number in each label of ${written.key} (${written.categories.slice(0, 2).join(', ')}) into a new column`,
    onPress: (opener, choose) => openFactsDialog({ field: written.key, readLabels: true, opener, added: chosen(choose) }),
  };
}
