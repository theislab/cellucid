/**
 * @fileoverview Gene signature's scores as Compute made them: the mounted
 * result of a set's step (`options/signature-options.js`
 * `signatureComputes`), and the two elements the analysis reads of it, the
 * score of each cell (a field named after the set) and the record of what
 * scored it (`uns['<score_name>']`: the genes scored, the controls, the
 * genes missing and those left out as constant).
 *
 * A step's result is the one mounted with that step's request
 * (`computed-value.js`: each result keeps the action as it was dispatched,
 * `asked`): what the step asked, with the action's defaults, whatever it
 * asked of its showing (`show`) and of a name a result held before it
 * (`if_exists`), which change neither its recipe nor its name. After the
 * step, its result is the one mounted under the set's name: a step that
 * found its recipe mounted made none, and one of another recipe replaced it.
 *
 * Pure: importable in Node.
 *
 * @module analysis/shared/signature-scores
 */

import { getActionCatalog } from '../../actions/index.js';
import { withDefaults } from '../../actions/schema.js';
import { canonicalJson } from '../../../data/anndata/transcode/kept-format.js';
import { presentedRef } from '../../../data/anndata/element-slots.js';
import { indexOf, pageKey } from '../../compute/computed-value.js';

/** What a request asks that neither its result's recipe nor its name depends on. */
const NOT_OF_THE_RESULT = Object.freeze(['show', 'if_exists']);

/** A request's parameters with its action's defaults, as the dispatcher records them, less what is not of the result. */
function askedOf(type, params) {
  const exact = withDefaults(getActionCatalog().get(type).params, params);
  return canonicalJson(Object.fromEntries(Object.entries(exact).filter(([key]) => !NOT_OF_THE_RESULT.includes(key))));
}

/**
 * The mounted result `step` made: the one mounted with its request, or null
 * when none is (the step was not taken, or its result was removed or
 * replaced since).
 *
 * @param {import('../../compute/computed-value.js').ComputedValue} value
 * @param {{type: string, params: Object}} step
 * @returns {import('../../compute/computed-value.js').MountedResult|null}
 */
export function scoreResultOf(value, step) {
  const wanted = askedOf(step.type, step.params);
  const found = value.results.filter(result => result.asked?.type === step.type && askedOf(step.type, result.asked.params) === wanted);
  if (found.length > 1) throw new RangeError(`${found.length} computed results answer one gene set's score: ${found.map(result => result.id).join(', ')}`);
  return found[0] ?? null;
}

/**
 * The score and the record a score result presents: each its element, and
 * the score's field as the page lists it (a modality's column under its
 * presented name, `rna:T_cells`).
 *
 * @param {import('../../compute/computed-value.js').MountedResult} result
 * @returns {{score: import('../../compute/computed-value.js').MountedElement, record: import('../../compute/computed-value.js').MountedElement, field: string}}
 */
export function scoreElementsOf(result) {
  const score = result.elements.find(element => element.structure === 'obs.numbers');
  const record = result.elements.find(element => element.structure === 'uns.record');
  if (score === undefined || record === undefined) {
    throw new RangeError(`The score result ${result.id} presents ${result.elements.map(element => `${element.slot}['${element.key}']`).join(', ')}, not a score and its record`);
  }
  return { score, record, field: presentedRef(score).key };
}

/**
 * Whether the score field `field` is the one result `id` made, as mounted
 * now: false when it is gone or another result's.
 *
 * @param {import('../../compute/computed-value.js').ComputedValue} value
 * @param {string} field - The field's key as the page lists it
 * @param {string} id
 */
export function scoreFieldIs(value, field, id) {
  return indexOf(value).byKey.get(pageKey({ slot: 'obs', key: field }))?.result.id === id;
}
