/**
 * @fileoverview Gene signature's scores as Compute made them: the mounted
 * result of a set's step (`options/signature-options.js`
 * `signatureComputes`), and the two elements the analysis reads of it, the
 * score of each cell (a field named after the set) and the record of what
 * scored it (`uns['<score_name>']`: the genes scored, the controls, the
 * genes missing and those left out as constant).
 *
 * A step's result is the one mounted that answers its request
 * (`computed-value.js`: each result keeps the action as it was dispatched,
 * `asked`, and what the run made of it, `recipe`): each option the step's
 * flavour reads was asked for as the step asks, or came to that (Automatic
 * values that were the step's, the mapped matrix by its name), whatever was
 * asked of its showing (`show`) and of a name a result held before it
 * (`if_exists`), which change neither its recipe nor its name. After the
 * step, its result is the one mounted under the set's name: a step that
 * found its recipe mounted made none, so that result answers it, whoever
 * asked for it and in what words; one of another recipe replaced it.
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
import { SCORE_GENES } from '../../compute/methods/score-genes.js';

/** What a request asks that neither its result's recipe nor its name depends on. */
const NOT_OF_THE_RESULT = Object.freeze(['show', 'if_exists']);

/**
 * A request's parameters with its action's defaults, as the dispatcher records them.
 *
 * @param {string} type
 * @param {Object} params
 * @returns {Record<string, any>}
 */
const exactly = (type, params) => /** @type {Record<string, any>} */ (withDefaults(getActionCatalog().get(type).params, params));

const same = (a, b) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/**
 * The mounted result `step` made or found: the one that answers its
 * request, or null when none does (the step was not taken, or its result was
 * removed or replaced since).
 *
 * @param {import('../../compute/computed-value.js').ComputedValue} value
 * @param {{type: string, params: Object}} step
 * @param {string|null} [mapped] - The matrix the data mapping shows, by the name an option names it by: the one a step
 *   that names none reads
 * @returns {import('../../compute/computed-value.js').MountedResult|null}
 */
export function scoreResultOf(value, step, mapped = null) {
  const wanted = exactly(step.type, step.params);
  const { options } = SCORE_GENES;
  // An option another flavour reads says nothing of this score.
  const read = Object.keys(wanted).filter(key => !NOT_OF_THE_RESULT.includes(key) && (!options.keys.includes(key) || options.isVisible(key, wanted)));
  const found = value.results.filter(({ asked, recipe }) => {
    if (asked?.type !== step.type) return false;
    const given = exactly(step.type, asked.params);
    return read.every(key => same(given[key], wanted[key]) || (Object.hasOwn(recipe.params, key) && same(recipe.params[key], wanted[key]))
      || (key === 'matrix' && same(given.matrix ?? mapped, wanted.matrix ?? mapped)));
  });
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
